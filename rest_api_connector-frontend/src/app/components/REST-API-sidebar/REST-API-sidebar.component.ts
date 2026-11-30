import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, effect, ElementRef, inject, input, InputSignal, NgZone } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ApplicationVariable, RobotSettings, SidebarItemPresenter, SidebarPresenterAPI, VariableDescriptionWithReference } from '@universal-robots/contribution-api';
import { DropdownOption, SelectedType, TabInputValue, TabInputVariable } from '@universal-robots/ui-models';
import { Subscription } from 'rxjs';
import { backendXmlRpcUrl } from '../../backend/register-connections';
import { RestXmlRpcClient } from '../../backend/xmlrpc-client';
import {
    commandAsksForMission,
    commandBodyFieldDefaults,
    commandBodyFields,
    commandBodyVariableName,
    commandBodyFromValues,
    CommandBodyField,
    commandPathFields,
    commandPathFromValues,
    CommandPathField,
    enqueueMissionBody,
    LiteralOrVariable,
    missionIdFromBody,
} from '../../models/connection-catalog';
import { HttpMethod, RestConnection } from '../../models/rest-connection';
import { REST_API_APPLICATION_NODE_TYPE, RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import { commandIdAfterServerChange, HTTP_METHODS, isHttpMethod } from '../REST-API-program-node/REST-API-program-node.logic';
import { CUSTOM_COMMAND_ID } from '../REST-API-program-node/REST-API-program-node.node';
import {
    formatSidebarResponse,
    readSentMessage,
    sendSidebarRequest,
    SIDEBAR_CUSTOM_OPTION,
    sidebarRequestArguments,
} from './REST-API-sidebar.logic';
import {
    createSidebarLogEntry,
    openSidebarSession,
    SidebarLogEntry,
    writeSidebarSession,
} from './REST-API-sidebar.session';

/** How often the open sidebar re-reads the application node. */
const NODE_POLL_MS = 500;

interface SignalSidebarItemPresenter extends Omit<SidebarItemPresenter, 'robotSettings' | 'presenterAPI'> {
    robotSettings: InputSignal<RobotSettings | undefined>;
    presenterAPI: InputSignal<SidebarPresenterAPI | undefined>;
}

/**
 * Sends a request and keeps every exchange in a log, newest first.
 * The server, command, typed fields, and log are remembered in memory, so closing
 * the sidebar and opening it again shows the same form.
 * Nothing is written back to the application node or to a program variable.
 */
@Component({
    templateUrl: './REST-API-sidebar.component.html',
    styleUrls: ['./REST-API-sidebar.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class RestApiSidebarComponent implements SignalSidebarItemPresenter {
    protected readonly translateService = inject(TranslateService);
    private readonly cd = inject(ChangeDetectorRef);
    private readonly ngZone = inject(NgZone);
    private readonly elementRef = inject(ElementRef<HTMLElement>);
    /** Read once, before the connection effect runs, so a missing presenter cannot wipe it. */
    private readonly opened = openSidebarSession();
    private closed = false;

    readonly robotSettings = input<RobotSettings | undefined>();
    readonly presenterAPI = input<SidebarPresenterAPI | undefined>();

    readonly httpMethods: readonly HttpMethod[] = HTTP_METHODS;
    /** A body part is typed text or a string variable, not an expression. */
    readonly fieldDisabledTabs: SelectedType[] = ['EXPRESSION'];
    fieldVariables: TabInputVariable[] = [];

    connections: RestConnection[] = [];
    connectionId = this.opened.session.connectionId;
    /**
     * Stable arrays. A new array on every check makes ng-select rebuild the open menu
     * between pointerdown and click, so the clicked server is gone before it can be selected.
     */
    serverOptions: DropdownOption[] = [];
    commandOptions: DropdownOption[] = [];
    /** Null until a command is chosen. Empty when Custom is selected. */
    commandId: string | null = this.opened.session.commandId;
    method: HttpMethod = this.opened.session.method;
    path = this.opened.session.path;
    body = this.opened.session.body;
    fieldInputs: Record<string, LiteralOrVariable> = { ...(this.opened.session.fieldInputs ?? {}) };
    pathInputs: Record<string, LiteralOrVariable> = { ...(this.opened.session.pathInputs ?? {}) };
    /** Newest exchange first. */
    log: SidebarLogEntry[] = this.opened.session.log;
    sending = false;

    /** Latest HTTP message the backend sent. Empty until a request is recorded. */
    get sentText(): string {
        return this.log[0]?.sentText ?? '';
    }

    /** Latest response in the log. Empty until a request is recorded. */
    get responseText(): string {
        return this.log[0]?.responseText ?? '';
    }

    private refreshTicket = 0;
    private serverOptionsKey = '';
    private commandOptionsKey = '';
    private variableValues: Record<string, string> = {};
    private variablesSubscription?: Subscription;
    private watchedPresenter?: SidebarPresenterAPI;
    private watchedNodePresenter?: SidebarPresenterAPI;
    private nodePoll?: ReturnType<typeof setInterval>;
    private pollInFlight = false;
    private connectionsSignature = '';

    constructor() {
        document.addEventListener('pointerdown', this.claimDropdownPanels, true);
        inject(DestroyRef).onDestroy(() => {
            this.closed = true;
            if (this.nodePoll !== undefined) {
                clearInterval(this.nodePoll);
            }
            this.variablesSubscription?.unsubscribe();
            document.removeEventListener('pointerdown', this.claimDropdownPanels, true);
        });
    }

    /**
     * ur-dropdown appends its menu to the first `.ur-dropdown-panel-container` in the document,
     * which is outside this sidebar. A press there never reaches the row. Hold the menu in this
     * component for the open that follows this press.
     */
    private readonly claimDropdownPanels = (event: Event): void => {
        const host = this.elementRef.nativeElement;
        const target = event.target;
        if (!(target instanceof Node) || !host.contains(target)) {
            return;
        }
        const mine = host.querySelector('.sidebar-dropdown-panels');
        if (!(mine instanceof HTMLElement)) {
            return;
        }
        const parked: HTMLElement[] = [];
        document.querySelectorAll('.ur-dropdown-panel-container').forEach((node) => {
            if (node !== mine && node instanceof HTMLElement) {
                node.classList.remove('ur-dropdown-panel-container');
                parked.push(node);
            }
        });
        requestAnimationFrame(() => {
            for (const node of parked) {
                node.classList.add('ur-dropdown-panel-container');
            }
        });
    };

    private readonly syncLanguage = effect(() => {
        const language = this.robotSettings()?.language;
        if (language) {
            this.translateService.use(language);
        }
        this.translateService.setDefaultLang('en');
    });

    private readonly loadConnections = effect(() => {
        const api = this.presenterAPI();
        this.watchVariables(api);
        this.startWatchingNode(api);
        void this.refreshConnections(api);
    });

    get selectedConnection(): RestConnection | undefined {
        if (!this.connectionId) {
            return undefined;
        }
        return this.connections.find((connection) => connection.id === this.connectionId);
    }

    get serverSelection(): string | undefined {
        return this.connectionId || undefined;
    }

    get commandSelection(): string | null {
        if (this.commandId === null) {
            return null;
        }
        return this.commandId === CUSTOM_COMMAND_ID ? SIDEBAR_CUSTOM_OPTION : this.commandId;
    }

    get showCustomFields(): boolean {
        return this.commandId === CUSTOM_COMMAND_ID;
    }

    /** Custom types one body. A saved command uses {@link bodyFields} instead. */
    get showBodyField(): boolean {
        return this.commandId === CUSTOM_COMMAND_ID;
    }

    /** One field per part of the selected command's body. */
    get bodyFields(): CommandBodyField[] {
        const command = this.selectedSavedCommand();
        return command ? commandBodyFields(command) : [];
    }

    /** One field per `{name}` in the selected command's path. */
    get pathFields(): CommandPathField[] {
        const command = this.selectedSavedCommand();
        return command ? commandPathFields(command) : [];
    }

    /** Mission id asked for when Enqueue mission is selected. */
    get showMissionField(): boolean {
        const command = this.selectedSavedCommand();
        return !!command && commandAsksForMission(command);
    }

    get missionId(): string {
        return missionIdFromBody(this.body);
    }

    get canSend(): boolean {
        if (this.fieldsBlocked) {
            return false;
        }
        return sidebarRequestArguments(this.selectedConnection, this.commandId, this.method, this.path, this.body, this.savedPath) !== undefined;
    }

    private fieldsBlocked = false;
    /** Path sent for a saved command that has `{name}` placeholders. Empty until every part is known. */
    private savedPath = '';

    selectServer(event: unknown): void {
        const connectionId = optionValue(event);
        if (!connectionId || connectionId === this.connectionId) {
            return;
        }
        const next = this.connections.find((connection) => connection.id === connectionId);
        this.connectionId = connectionId;
        this.commandId = commandIdAfterServerChange(this.commandId, next);
        this.rebuildCommandOptions();
        this.remember();
        this.cd.detectChanges();
    }

    selectCommand(event: unknown): void {
        const selected = optionValue(event);
        if (selected === undefined) {
            return;
        }
        const commandId = selected === SIDEBAR_CUSTOM_OPTION ? CUSTOM_COMMAND_ID : selected;
        if (commandId === this.commandId) {
            return;
        }
        this.commandId = commandId;
        this.fieldInputs = {};
        this.pathInputs = {};
        this.fieldsBlocked = false;
        this.savedPath = '';
        if (commandId !== CUSTOM_COMMAND_ID) {
            const command = this.selectedConnection?.commands.find((item) => item.id === commandId);
            const fields = command ? commandBodyFields(command) : [];
            const pathFields = command ? commandPathFields(command) : [];
            for (const field of pathFields) {
                this.pathInputs[field.key] = { selectedType: 'VALUE', value: '' };
            }
            if (command && fields.length > 0) {
                const defaults = commandBodyFieldDefaults(command);
                for (const field of fields) {
                    this.fieldInputs[field.key] = { selectedType: 'VALUE', value: defaults[field.key] ?? '' };
                }
            } else {
                this.body = '';
            }
            this.syncParts();
        }
        this.remember();
        this.cd.detectChanges();
    }

    setMethod(event: unknown): void {
        const method = optionValue(event);
        if (!isHttpMethod(method) || method === this.method) {
            return;
        }
        this.method = method;
        this.remember();
        this.cd.markForCheck();
    }

    setPath(value: string): void {
        this.path = value;
        this.remember();
        this.cd.markForCheck();
    }

    setBody(value: string | number): void {
        this.body = String(value);
        this.remember();
        this.cd.markForCheck();
    }

    bodyFieldInput(field: CommandBodyField): TabInputValue {
        const stored = this.fieldInputs[field.key];
        if (stored?.selectedType === 'VARIABLE') {
            return { selectedType: 'VARIABLE', value: stored.value };
        }
        return { selectedType: 'VALUE', value: stored?.value ?? '' };
    }

    bodyFieldLabel(field: CommandBodyField): string {
        if (field.whole) {
            return this.translateService.instant('presenter.rest-api.body');
        }
        return this.fieldLabel(field.key);
    }

    fieldLabel(key: string): string {
        const translationKey = `presenter.rest-api.fields.${key}`;
        const label = this.translateService.instant(translationKey);
        return label === translationKey ? key : label;
    }

    pathFieldInput(field: CommandPathField): TabInputValue {
        const stored = this.pathInputs[field.key];
        if (stored?.selectedType === 'VARIABLE') {
            return { selectedType: 'VARIABLE', value: stored.value };
        }
        return { selectedType: 'VALUE', value: stored?.value ?? '' };
    }

    /** Typed text, or a string variable whose current value is placed in the path. */
    setPathField(field: CommandPathField, input: TabInputValue): void {
        if (input.selectedType !== 'VALUE' && input.selectedType !== 'VARIABLE') {
            return;
        }
        if (input.selectedType === 'VARIABLE') {
            const name = String(input.value);
            if (!this.fieldVariables.some((variable) => variable.name === name)) {
                return;
            }
            this.pathInputs = { ...this.pathInputs, [field.key]: { selectedType: 'VARIABLE', value: name } };
        } else {
            this.pathInputs = { ...this.pathInputs, [field.key]: { selectedType: 'VALUE', value: String(input.value) } };
        }
        this.syncParts();
        this.remember();
        this.cd.markForCheck();
    }

    /** Typed text, or a string variable whose current value is sent. */
    setBodyField(field: CommandBodyField, input: TabInputValue): void {
        if (input.selectedType !== 'VALUE' && input.selectedType !== 'VARIABLE') {
            return;
        }
        if (input.selectedType === 'VARIABLE') {
            const name = String(input.value);
            if (!this.fieldVariables.some((variable) => variable.name === name)) {
                return;
            }
            this.fieldInputs = { ...this.fieldInputs, [field.key]: { selectedType: 'VARIABLE', value: name } };
        } else {
            this.fieldInputs = { ...this.fieldInputs, [field.key]: { selectedType: 'VALUE', value: String(input.value) } };
        }
        this.syncParts();
        this.remember();
        this.cd.markForCheck();
    }

    /** Store the mission as the enqueue body. A blank mission clears it. */
    setMission(value: string | number): void {
        const missionId = String(value).trim();
        this.body = missionId ? enqueueMissionBody(missionId) : '';
        this.remember();
        this.cd.markForCheck();
    }

    private selectedSavedCommand() {
        if (!this.commandId || this.commandId === CUSTOM_COMMAND_ID) {
            return undefined;
        }
        return this.selectedConnection?.commands.find((item) => item.id === this.commandId);
    }

    async send(): Promise<void> {
        const api = this.presenterAPI();
        if (this.sending || !api || !this.canSend) {
            return;
        }
        this.sending = true;
        this.cd.markForCheck();
        let recorded = false;
        let sentAt = new Date();
        try {
            await this.refreshConnections(api);
            const args = sidebarRequestArguments(this.selectedConnection, this.commandId, this.method, this.path, this.body, this.savedPath);
            if (!args) {
                return;
            }
            sentAt = new Date();
            const client = new RestXmlRpcClient(backendXmlRpcUrl(api));
            const result = await sendSidebarRequest(client, this.connections, args);
            this.record(readSentMessage(result), formatSidebarResponse(result), sentAt);
            recorded = true;
        } catch (error) {
            this.record('', error instanceof Error ? error.message : 'Request failed', sentAt);
            recorded = true;
        } finally {
            this.sending = false;
            this.remember();
            if (!this.closed) {
                this.cd.detectChanges();
                if (recorded) {
                    this.scrollLogToLatest();
                }
            }
        }
    }

    /** Put this exchange above the ones already on screen. */
    private record(sentText: string, responseText: string, sentAt: Date): void {
        this.log = [createSidebarLogEntry(sentText, responseText, sentAt), ...this.log];
    }

    /** The newest row is first. A scrolled pane jumps back to it after Send. */
    private scrollLogToLatest(): void {
        const pane = this.elementRef.nativeElement.querySelector('.log');
        if (pane instanceof HTMLElement) {
            pane.scrollTop = 0;
        }
    }

    /**
     * The API has no change event for the application node, so the open sidebar asks for it
     * again on a short timer. A command turned off in the application node leaves the list
     * on the next check.
     */
    private startWatchingNode(api: SidebarPresenterAPI | undefined): void {
        if (!api || api === this.watchedNodePresenter) {
            return;
        }
        this.watchedNodePresenter = api;
        if (this.nodePoll !== undefined) {
            clearInterval(this.nodePoll);
        }
        // Outside the zone, so a timer that never ends does not keep the app from being stable.
        this.nodePoll = this.ngZone.runOutsideAngular(() => setInterval(() => {
            if (this.closed || this.sending || this.pollInFlight) {
                return;
            }
            this.pollInFlight = true;
            this.ngZone.run(() => {
                void this.refreshConnections(api, true).finally(() => {
                    this.pollInFlight = false;
                });
            });
        }, NODE_POLL_MS));
    }

    private async refreshConnections(api: SidebarPresenterAPI | undefined, onlyIfChanged = false): Promise<void> {
        const ticket = ++this.refreshTicket;
        if (!api) {
            // The presenter is not attached yet. An empty list here would drop the remembered server.
            return;
        }
        try {
            const node = (await api.applicationService.getApplicationNode(
                REST_API_APPLICATION_NODE_TYPE,
            )) as RestApiApplicationNodeNode;
            const connections = Array.isArray(node?.connections) ? node.connections : [];
            if (onlyIfChanged && JSON.stringify(connections) === this.connectionsSignature) {
                return;
            }
            this.applyConnections(ticket, connections);
        } catch {
            // Keep the list already on screen. An empty replacement would register nothing
            // and drop the credentials the backend is holding.
        }
    }

    private applyConnections(ticket: number, connections: RestConnection[]): void {
        if (ticket !== this.refreshTicket) {
            return;
        }
        this.connectionsSignature = JSON.stringify(connections);
        this.connections = connections;
        this.keepSelection();
        this.syncParts();
        this.rebuildServerOptions();
        this.rebuildCommandOptions();
        this.remember();
        this.cd.markForCheck();
    }

    /** Same array until the server names actually change, so an open menu survives a check. */
    private rebuildServerOptions(): void {
        const key = this.connections.map((connection) => `${connection.id}\u0000${connection.name}\u0000${connection.host}`).join('\n');
        if (key === this.serverOptionsKey) {
            return;
        }
        this.serverOptionsKey = key;
        this.serverOptions = this.connections.map((connection) => ({
            label: connection.name || connection.host || connection.id,
            value: connection.id,
        }));
    }

    /** Same array until the selected server's enabled commands, or the Custom label, change. */
    private rebuildCommandOptions(): void {
        const customLabel = this.translateService.instant('presenter.rest-api.program.custom');
        const enabled = (this.selectedConnection?.commands ?? []).filter((command) => command.enabled);
        const key = `${this.selectedConnection?.id ?? ''}\u0000${customLabel}\u0000${enabled.map((command) => `${command.id}\u0000${command.name}`).join('\n')}`;
        if (key === this.commandOptionsKey) {
            return;
        }
        this.commandOptionsKey = key;
        this.commandOptions = [
            ...enabled.map((command) => ({ label: command.name, value: command.id })),
            { label: customLabel, value: SIDEBAR_CUSTOM_OPTION },
        ];
    }

    /** Write the body and the path from each part. Send stays off until every variable value is known. */
    private syncParts(): void {
        this.fieldsBlocked = this.syncBodyFromFields() || this.syncPathFromFields();
    }

    /**
     * Write the body from each part.
     * A variable uses its current value. Returns true when Send must stay off.
     */
    private syncBodyFromFields(): boolean {
        const command = this.selectedSavedCommand();
        const bodyVariable = command ? commandBodyVariableName(command) : '';
        if (bodyVariable) {
            // The body is set in the application node: the current value of that variable.
            const resolved = this.variableValues[bodyVariable];
            this.body = resolved ?? '';
            return resolved === undefined;
        }
        const fields = command ? commandBodyFields(command) : [];
        if (!command || fields.length === 0) {
            return false;
        }
        const values: Record<string, string> = {};
        for (const field of fields) {
            const input = this.fieldInputs[field.key] ?? { selectedType: 'VALUE', value: '' };
            if (input.selectedType === 'VARIABLE') {
                const resolved = this.variableValues[input.value];
                if (resolved === undefined) {
                    this.body = '';
                    return true;
                }
                values[field.key] = resolved;
            } else {
                values[field.key] = input.value;
            }
        }
        this.body = commandBodyFromValues(command, values);
        return false;
    }

    /**
     * Fill `{name}` from each path part.
     * A blank part, or a variable with no current value, leaves the path unset.
     */
    private syncPathFromFields(): boolean {
        const command = this.selectedSavedCommand();
        const fields = command ? commandPathFields(command) : [];
        if (!command || fields.length === 0) {
            this.savedPath = '';
            return false;
        }
        const values: Record<string, string> = {};
        for (const field of fields) {
            const input = this.pathInputs[field.key] ?? { selectedType: 'VALUE', value: '' };
            if (input.selectedType === 'VARIABLE') {
                const resolved = this.variableValues[input.value];
                if (!resolved?.trim()) {
                    this.savedPath = '';
                    return true;
                }
                values[field.key] = resolved;
            } else if (!input.value.trim()) {
                this.savedPath = '';
                return true;
            } else {
                values[field.key] = input.value.trim();
            }
        }
        this.savedPath = commandPathFromValues(command, values);
        return false;
    }

    private watchVariables(api: SidebarPresenterAPI | undefined): void {
        if (!api || api === this.watchedPresenter) {
            return;
        }
        this.watchedPresenter = api;
        this.variablesSubscription?.unsubscribe();
        const subscriptions = new Subscription();
        this.variablesSubscription = subscriptions;
        const variables = api.variableService?.variables;
        if (typeof variables === 'function') {
            subscriptions.add(variables.call(api.variableService).subscribe((listed: VariableDescriptionWithReference[]) => {
                if (this.closed) {
                    return;
                }
                const strings = (Array.isArray(listed) ? listed : []).filter((item) => item.valueType === 'string' && item.isDeleted !== true);
                this.fieldVariables = strings.map((item) => ({
                    name: item.name,
                    valueType: 'string' as const,
                    suppressed: item.programNodeMetadata?.isSuppressed === true,
                }));
                this.cd.markForCheck();
            }));
        }
        const applicationVariables = api.applicationVariablesService?.applicationVariables;
        if (typeof applicationVariables === 'function') {
            subscriptions.add(applicationVariables.call(api.applicationVariablesService).subscribe((variablesByName) => {
                if (this.closed) {
                    return;
                }
                const values: Record<string, string> = {};
                const record = variablesByName && typeof variablesByName === 'object' ? variablesByName as Record<string, ApplicationVariable> : {};
                for (const entry of Object.values(record)) {
                    const name = entry?.variable?.name;
                    if (!name) {
                        continue;
                    }
                    const value = entry.value;
                    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
                        values[name] = String(value);
                    }
                }
                this.variableValues = values;
                this.syncParts();
                this.cd.markForCheck();
            }));
        }
    }

    private keepSelection(): void {
        if (this.connectionId && !this.connections.some((connection) => connection.id === this.connectionId)) {
            this.connectionId = '';
            this.commandId = null;
            return;
        }
        if (this.commandId === null || this.commandId === CUSTOM_COMMAND_ID) {
            return;
        }
        const command = this.selectedConnection?.commands.find((item) => item.id === this.commandId);
        if (!command?.enabled) {
            this.commandId = null;
        }
    }

    /** A newer sidebar owns the session after this one, so a late reply cannot overwrite it. */
    private remember(): void {
        writeSidebarSession(this.opened.owner, {
            connectionId: this.connectionId,
            commandId: this.commandId,
            method: this.method,
            path: this.path,
            body: this.body,
            fieldInputs: this.fieldInputs,
            pathInputs: this.pathInputs,
            log: this.log,
        });
    }
}

function optionValue(event: unknown): string | undefined {
    if (typeof event === 'string') {
        return event;
    }
    if (event && typeof event === 'object' && 'value' in event) {
        const value = (event as { value: unknown }).value;
        return typeof value === 'string' ? value : undefined;
    }
    return undefined;
}
