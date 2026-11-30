import { TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { first } from 'rxjs/operators';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, Input, OnChanges, OnDestroy, SimpleChanges } from '@angular/core';
import { ApplicationPresenterAPI, ApplicationPresenter, ApplicationVariable, RobotSettings } from '@universal-robots/contribution-api';
import { CloseReason, InputValidator, SelectedType, TabInputValue, TabInputVariable } from '@universal-robots/ui-models';
import { backendXmlRpcUrl, registerConnectionsIfChanged } from '../../backend/register-connections';
import { RestXmlRpcClient } from '../../backend/xmlrpc-client';
import {
    appendMissingPresetCommands,
    assignUniqueCommandNames,
    assignUniqueConnectionNames,
    createConnection,
    createUserCommand,
    DEFAULT_COMMAND_NAME,
    defaultConnectionName,
    SERVER_NAME_MAX_LENGTH,
    uniqueCommandName,
    uniqueConnectionName,
} from '../../models/connection-catalog';
import { ConnectionKind, HttpMethod, RestAuth, RestCommand, RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeNode } from './REST-API-application-node.node';

const CONNECTION_KINDS: readonly ConnectionKind[] = ['ur', 'mir', 'other'];
const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
const SCHEMES: readonly ('http' | 'https')[] = ['http', 'https'];
const AUTH_TYPES: readonly RestAuth['type'][] = ['none', 'basic', 'bearer', 'apiKey'];

type AuthField = 'username' | 'password' | 'token' | 'header' | 'value';

@Component({
    templateUrl: './REST-API-application-node.component.html',
    styleUrls: ['./REST-API-application-node.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class RestApiApplicationNodeComponent implements ApplicationPresenter, OnChanges, OnDestroy {
    @Input() applicationAPI: ApplicationPresenterAPI;
    @Input() robotSettings: RobotSettings;
    @Input() applicationNode: RestApiApplicationNodeNode;

    readonly kinds: ConnectionKind[] = ['ur', 'mir', 'other'];
    readonly httpMethods: HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
    readonly schemes: Array<'http' | 'https'> = ['http', 'https'];
    readonly authTypes: Array<RestAuth['type']> = ['none', 'basic', 'bearer', 'apiKey'];

    selectedConnectionId = '';
    portDraft = '';
    /** Name shown in the field. It is written onto the server only when it is unique. */
    nameDraft = '';
    /** A body is typed text or a string application variable, not an expression. */
    readonly bodyDisabledTabs: SelectedType[] = ['EXPRESSION'];
    bodyVariables: TabInputVariable[] = [];
    readonly serverNameValidators: InputValidator[] = [(value) => this.serverNameError(String(value))];

    protected readonly translateService = inject(TranslateService);
    protected readonly cd = inject(ChangeDetectorRef);

    readonly kindLabel = (value: string): string => this.translateService.instant(`presenter.rest-api.kinds.${value}`);
    readonly authLabel = (value: string): string => this.translateService.instant(`presenter.rest-api.auth.${value}`);

    private readonly commandNameDrafts = new Map<string, string>();
    private readonly commandNameValidators = new Map<string, InputValidator>();
    private variablesSubscription?: Subscription;
    private watchedApi?: ApplicationPresenterAPI;

    ngOnDestroy(): void {
        this.variablesSubscription?.unsubscribe();
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes?.applicationAPI) {
            this.watchApplicationVariables();
        }
        if (changes?.applicationNode?.currentValue) {
            this.ensureConnections();
            this.repairCatalog();
            this.keepSelection();
            this.repairDuplicateNames();
            this.repairDuplicateCommandNames();
        }

        if (changes?.robotSettings) {
            if (!changes?.robotSettings?.currentValue) {
                return;
            }

            if (changes?.robotSettings?.isFirstChange()) {
                if (changes?.robotSettings?.currentValue) {
                    this.translateService.use(changes?.robotSettings?.currentValue?.language);
                }
                this.translateService.setDefaultLang('en');
            }

            this.translateService
                .use(changes?.robotSettings?.currentValue?.language)
                .pipe(first())
                .subscribe(() => {
                    this.cd.detectChanges();
                });
        }
    }

    get selectedConnection(): RestConnection | undefined {
        return this.applicationNode?.connections?.find((connection) => connection.id === this.selectedConnectionId);
    }

    selectConnection(id: string): void {
        this.selectedConnectionId = id;
        this.syncPortDraft();
        this.cd.detectChanges();
    }

    addConnection(kind: ConnectionKind): Promise<void> {
        const created = createConnection(kind, {
            name: uniqueConnectionName(defaultConnectionName(kind), this.connections().map((connection) => connection.name)),
        });
        this.applicationNode.connections = [...this.connections(), created];
        this.selectConnection(created.id);
        return this.saveNode();
    }

    /** Ask before removing a server. Only a confirmed dialog deletes it. */
    async deleteConnection(id: string): Promise<void> {
        const connection = this.connections().find((item) => item.id === id);
        if (!connection || !(await this.confirmServerDelete(connection))) {
            return;
        }
        this.applicationNode.connections = this.connections().filter((item) => item.id !== id);
        if (this.selectedConnectionId === id) {
            this.selectConnection(this.applicationNode.connections[0]?.id ?? '');
        }
        return this.saveNode();
    }

    changeKind(connection: RestConnection, event: unknown): Promise<void> | void {
        const kind = this.asChoice(event, CONNECTION_KINDS);
        if (!kind || kind === connection.kind) {
            return;
        }
        const replacement = createConnection(kind, {
            id: connection.id,
            name: connection.name,
            host: connection.host,
        });
        this.applicationNode.connections = this.connections().map((item) => (item.id === connection.id ? replacement : item));
        this.syncPortDraft();
        return this.saveNode();
    }

    setText(connection: RestConnection, field: 'name' | 'host' | 'basePath', value: string): void {
        if (field === 'name') {
            this.nameDraft = value;
            return;
        }
        if (field === 'basePath' && connection.kind !== 'other') {
            return;
        }
        connection[field] = value;
    }

    /** Keep the previous name when the field is blank, too long, or matches another server. */
    commitName(connection: RestConnection): Promise<void> {
        const next = this.nameDraft.trim();
        const fits = next.length > 0 && next.length <= SERVER_NAME_MAX_LENGTH;
        if (fits && this.serverNameIsAvailable(next, connection.id)) {
            connection.name = next;
            this.nameDraft = next;
        } else {
            this.nameDraft = connection.name;
        }
        return this.saveNode();
    }

    setScheme(connection: RestConnection, event: unknown): Promise<void> | void {
        if (connection.kind !== 'other') {
            return;
        }
        const scheme = this.asChoice(event, SCHEMES);
        if (!scheme || connection.scheme === scheme) {
            return;
        }
        connection.scheme = scheme;
        return this.saveNode();
    }

    commitPort(connection: RestConnection): Promise<void> {
        if (connection.kind === 'other') {
            const port = Number(this.portDraft);
            if (Number.isInteger(port) && port >= 1 && port <= 65535) {
                connection.port = port;
                this.portDraft = String(port);
            } else {
                this.portDraft = String(connection.port);
            }
        }
        return this.saveNode();
    }

    setAuthType(connection: RestConnection, event: unknown): Promise<void> | void {
        if (connection.kind !== 'other') {
            return;
        }
        const type = this.asChoice(event, AUTH_TYPES);
        if (!type || connection.auth.type === type) {
            return;
        }
        connection.auth = createAuth(type);
        return this.saveNode();
    }

    authField(connection: RestConnection, field: AuthField): string {
        const auth = connection.auth;
        if (field === 'username' && auth.type === 'basic') {
            return auth.username;
        }
        if (field === 'password' && auth.type === 'basic') {
            return auth.password;
        }
        if (field === 'token' && auth.type === 'bearer') {
            return auth.token;
        }
        if (field === 'header' && auth.type === 'apiKey') {
            return auth.header;
        }
        if (field === 'value' && auth.type === 'apiKey') {
            return auth.value;
        }
        return '';
    }

    setAuthField(connection: RestConnection, field: AuthField, value: string): void {
        const auth = connection.auth;
        if (field === 'username' && auth.type === 'basic') {
            auth.username = value;
        } else if (field === 'password' && auth.type === 'basic') {
            auth.password = value;
        } else if (field === 'token' && auth.type === 'bearer') {
            auth.token = value;
        } else if (field === 'header' && auth.type === 'apiKey') {
            auth.header = value;
        } else if (field === 'value' && auth.type === 'apiKey') {
            auth.value = value;
        }
    }

    onCommandToggle(command: RestCommand, event: Event): void {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) {
            return;
        }
        this.setCommandEnabled(command, target.checked);
    }

    setCommandEnabled(command: RestCommand, enabled: boolean): Promise<void> | void {
        if (command.presetKey === '') {
            command.enabled = true;
            return;
        }
        command.enabled = enabled;
        return this.saveNode();
    }

    addUserCommand(connection: RestConnection): Promise<void> | void {
        connection.commands = [
            ...connection.commands,
            createUserCommand({
                name: uniqueCommandName(DEFAULT_COMMAND_NAME, connection.commands),
                method: 'GET',
                path: '',
            }),
        ];
        return this.saveNode();
    }

    updateUserCommand(
        connection: RestConnection,
        command: RestCommand,
        patch: Partial<Pick<RestCommand, 'name' | 'method' | 'path' | 'body'>>,
    ): void {
        if (command.presetKey !== '') {
            return;
        }
        if (patch.name !== undefined && this.commandNameIsAvailable(connection, command, patch.name)) {
            command.name = patch.name.trim();
        }
        if (patch.method !== undefined) {
            command.method = patch.method;
        }
        if (patch.path !== undefined) {
            command.path = patch.path;
        }
        if (patch.body !== undefined) {
            command.body = patch.body;
        }
        command.enabled = true;
    }

    setUserMethod(connection: RestConnection, command: RestCommand, event: unknown): Promise<void> | void {
        const method = this.asChoice(event, HTTP_METHODS);
        if (!method) {
            return;
        }
        this.updateUserCommand(connection, command, { method });
        return this.saveNode();
    }

    /** Name shown in a custom command's field. It is written onto the command only when it is free. */
    commandNameDraft(command: RestCommand): string {
        return this.commandNameDrafts.get(command.id) ?? command.name;
    }

    setCommandNameDraft(command: RestCommand, value: string): void {
        this.commandNameDrafts.set(command.id, value);
    }

    /** Keep the previous name when the field is blank or matches another custom command on the server. */
    commitCommandName(connection: RestConnection, command: RestCommand): Promise<void> {
        const draft = this.commandNameDrafts.get(command.id);
        if (draft !== undefined && command.presetKey === '' && this.commandNameIsAvailable(connection, command, draft)) {
            command.name = draft.trim();
        }
        this.commandNameDrafts.delete(command.id);
        return this.saveNode();
    }

    /** One validator per command, so the field is not handed a new function on every check. */
    commandNameValidator(connection: RestConnection, command: RestCommand): InputValidator {
        let validator = this.commandNameValidators.get(command.id);
        if (!validator) {
            validator = (value) => {
                const next = String(value).trim();
                if (!next) {
                    return this.translateService.instant('presenter.rest-api.commandNameRequired');
                }
                if (!this.commandNameIsAvailable(connection, command, next)) {
                    return this.translateService.instant('presenter.rest-api.commandNameTaken');
                }
                return null;
            };
            this.commandNameValidators.set(command.id, validator);
        }
        return validator;
    }

    /** Typed text, or the application variable whose value is the body. */
    bodyInput(command: RestCommand): TabInputValue {
        if (command.bodyVariable) {
            return { selectedType: 'VARIABLE', value: command.bodyVariable };
        }
        return { selectedType: 'VALUE', value: command.body };
    }

    /**
     * Store the body of a user-written command. Typed text is saved when the field loses focus.
     * Choosing a variable is saved at once. An unknown variable is ignored.
     */
    setUserBody(command: RestCommand, input: TabInputValue): Promise<void> | void {
        if (command.presetKey !== '') {
            return;
        }
        if (input.selectedType === 'VARIABLE') {
            const name = String(input.value);
            if (!this.bodyVariables.some((variable) => variable.name === name)) {
                return;
            }
            command.bodyVariable = name;
            command.body = '';
            return this.saveNode();
        }
        if (input.selectedType !== 'VALUE') {
            return;
        }
        delete command.bodyVariable;
        command.body = String(input.value);
    }

    deleteUserCommand(connection: RestConnection, commandId: string): Promise<void> | void {
        if (connection.commands.some((command) => command.id === commandId && command.presetKey !== '')) {
            return;
        }
        connection.commands = connection.commands.filter((command) => command.id !== commandId);
        return this.saveNode();
    }

    /** Persist the node, then register with the backend when the fingerprint differs. */
    async saveNode(): Promise<void> {
        this.cd.detectChanges();
        try {
            if (this.applicationAPI) {
                await this.applicationAPI.applicationNodeService.updateNode(this.applicationNode);
            }
            await this.registerSavedConnections();
        } catch {
            // The connection stays on the node. The worker retries registration when the program is built.
        }
    }

    private async registerSavedConnections(): Promise<void> {
        if (!this.applicationAPI) {
            return;
        }
        const client = new RestXmlRpcClient(backendXmlRpcUrl(this.applicationAPI));
        await registerConnectionsIfChanged(client, this.applicationNode.connections ?? []);
    }

    private async confirmServerDelete(connection: RestConnection): Promise<boolean> {
        const dialogService = this.applicationAPI?.dialogService;
        if (!dialogService) {
            return false;
        }
        const closed = await dialogService.openConfirmCancelDialog(
            this.translateService.instant('presenter.rest-api.deleteServer.title'),
            this.translateService.instant('presenter.rest-api.deleteServer.text', { name: connection.name }),
            'warning',
            this.translateService.instant('presenter.rest-api.deleteServer.confirm'),
            undefined,
            this.translateService.instant('presenter.rest-api.deleteServer.cancel'),
        );
        return closed.reason === CloseReason.CONFIRMED;
    }

    private connections(): RestConnection[] {
        if (!Array.isArray(this.applicationNode.connections)) {
            this.applicationNode.connections = [];
        }
        return this.applicationNode.connections;
    }

    private ensureConnections(): void {
        this.connections().forEach((connection) => {
            if (!Array.isArray(connection.commands)) {
                connection.commands = [];
            }
        });
    }

    /** Add catalog commands that a saved UR or MiR server does not have yet. */
    private repairCatalog(): void {
        const current = this.connections();
        const synced = appendMissingPresetCommands(current);
        if (synced === current) {
            return;
        }
        this.applicationNode.connections = synced;
        void this.saveNode();
    }

    /** Rename blank, repeated, or over-long servers and save when the opened node needs it. */
    private repairDuplicateNames(): void {
        const current = this.connections();
        const renamed = assignUniqueConnectionNames(current);
        if (renamed === current) {
            return;
        }
        this.applicationNode.connections = renamed;
        this.syncPortDraft();
        void this.saveNode();
    }

    /** Rename blank or repeated custom commands on a server and save when the opened node needs it. */
    private repairDuplicateCommandNames(): void {
        const current = this.connections();
        const renamed = assignUniqueCommandNames(current);
        if (renamed === current) {
            return;
        }
        this.applicationNode.connections = renamed;
        void this.saveNode();
    }

    private keepSelection(): void {
        const connections = this.applicationNode?.connections ?? [];
        const stillThere = connections.some((connection) => connection.id === this.selectedConnectionId);
        const nextId = stillThere ? this.selectedConnectionId : (connections[0]?.id ?? '');
        const changed = nextId !== this.selectedConnectionId;
        this.selectedConnectionId = nextId;
        if (changed) {
            this.syncPortDraft();
        }
    }

    private syncPortDraft(): void {
        const connection = this.selectedConnection;
        const port = connection?.port;
        this.portDraft = port === undefined ? '' : String(port);
        this.nameDraft = connection?.name ?? '';
    }

    private serverNameError(value: string): string | null {
        const next = value.trim();
        if (!next) {
            return this.translateService.instant('presenter.rest-api.nameRequired');
        }
        if (next.length > SERVER_NAME_MAX_LENGTH) {
            return this.translateService.instant('presenter.rest-api.nameTooLong', { max: SERVER_NAME_MAX_LENGTH });
        }
        if (!this.serverNameIsAvailable(next, this.selectedConnectionId)) {
            return this.translateService.instant('presenter.rest-api.nameTaken');
        }
        return null;
    }

    private commandNameIsAvailable(connection: RestConnection, command: RestCommand, name: string): boolean {
        const next = name.trim();
        if (!next) {
            return false;
        }
        return !connection.commands.some((other) => other !== command && other.presetKey === '' && other.name.trim() === next);
    }

    private serverNameIsAvailable(name: string, connectionId: string): boolean {
        if (!name) {
            return false;
        }
        return !this.connections().some((connection) => connection.id !== connectionId && connection.name.trim() === name);
    }

    /** String application variables, kept current while the node is open. */
    private watchApplicationVariables(): void {
        const api = this.applicationAPI;
        if (!api || api === this.watchedApi) {
            return;
        }
        this.watchedApi = api;
        this.variablesSubscription?.unsubscribe();
        const service = api.applicationVariablesService;
        if (typeof service?.applicationVariables !== 'function') {
            return;
        }
        this.variablesSubscription = service.applicationVariables().subscribe((byName) => {
            const record = byName && typeof byName === 'object' ? (byName as Record<string, ApplicationVariable>) : {};
            this.bodyVariables = Object.values(record)
                .filter((entry) => entry?.variable?.name && entry.variable.valueType === 'string')
                .map((entry) => ({ name: entry.variable.name, valueType: 'string' as const }));
            this.cd.markForCheck();
        });
    }

    private asChoice<T extends string>(event: unknown, allowed: readonly T[]): T | undefined {
        const value = typeof event === 'string' ? event : optionValue(event);
        return allowed.find((item) => item === value);
    }
}

function createAuth(type: RestAuth['type']): RestAuth {
    switch (type) {
        case 'none':
            return { type: 'none' };
        case 'basic':
            return { type: 'basic', username: '', password: '' };
        case 'bearer':
            return { type: 'bearer', token: '' };
        case 'apiKey':
            return { type: 'apiKey', header: '', value: '' };
    }
}

function optionValue(event: unknown): string | undefined {
    if (!event || typeof event !== 'object' || !('value' in event)) {
        return undefined;
    }
    const value = (event as { value: unknown }).value;
    return typeof value === 'string' ? value : undefined;
}
