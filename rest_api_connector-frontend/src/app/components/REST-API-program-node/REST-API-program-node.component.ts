import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, Input, OnChanges, OnDestroy, SimpleChanges } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    isVariableDeclaration,
    isVariableReference,
    ProgramPresenter,
    ProgramPresenterAPI,
    RobotSettings,
    VariableDeclaration,
    VariableDescriptionWithReference,
    VariableReference,
} from '@universal-robots/contribution-api';
import { CloseReason, DropdownOption, InputValidator, SelectedType, TabInputValue, TabInputVariable } from '@universal-robots/ui-models';
import { Subscription } from 'rxjs';
import { first } from 'rxjs/operators';
import {
    commandAsksForMission,
    commandBodyFieldDefaults,
    commandBodyFields,
    commandBodyFromValues,
    CommandBodyField,
    commandPathFields,
    CommandPathField,
    enqueueMissionBody,
    missionIdFromBody,
} from '../../models/connection-catalog';
import { RestConnection } from '../../models/rest-connection';
import { REST_API_APPLICATION_NODE_TYPE, RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import {
    commandIdAfterServerChange,
    hasRestProgramParameters,
    isHttpMethod,
    isRestVariableName,
    normalizeRestProgramNode,
} from './REST-API-program-node.logic';
import { claimPageDropdownPanel } from '../dropdown-panel';
import { COMMAND_FIELDS_DIALOG_TAG, CommandFieldsDialogModel } from './command-fields-dialog/command-fields-dialog.model';
import { CUSTOM_REQUEST_DIALOG_TAG, CustomRequestDialogModel } from './custom-request-dialog/custom-request-dialog.model';
import { CUSTOM_COMMAND_ID, RestApiProgramNodeNode } from './REST-API-program-node.node';

/** Dropdown value for Custom. The node stores an empty command id, which ng-select treats as no selection. */
const CUSTOM_OPTION_VALUE = '__custom__';

const BLANK_VARIABLE: VariableDeclaration = {
    id: '',
    name: '',
    valueType: 'string',
    _IDENTIFIER: 'VariableDeclaration',
};

@Component({
    templateUrl: './REST-API-program-node.component.html',
    styleUrls: ['./REST-API-program-node.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class RestApiProgramNodeComponent implements OnChanges, OnDestroy, ProgramPresenter {
    @Input() presenterAPI: ProgramPresenterAPI;
    @Input() robotSettings: RobotSettings;
    @Input() contributedNode: RestApiProgramNodeNode;

    /** A mission is a typed id or a string variable, not an expression. */
    readonly missionDisabledTabs: SelectedType[] = ['EXPRESSION'];
    missionVariables: TabInputVariable[] = [];

    connections: RestConnection[] = [];
    /**
     * Stable arrays. A new array on every check makes ng-select rebuild the open menu
     * between pointerdown and click, so the clicked row is gone before it can be selected.
     */
    serverOptions: DropdownOption[] = [];
    commandOptions: DropdownOption[] = [];
    /** Variables already in the program, plus this node's own declaration when it is not in that list yet. */
    variableOptions: DropdownOption[] = [];
    variableCreateLabel = '';
    variableCreateIcon = 'pencil';

    /**
     * The name typed for a new variable. Empty, an invalid identifier, or a name already in use is rejected.
     * Renaming the variable this node declares may keep its current name.
     */
    readonly variableNameValidator: InputValidator<string> = (name) => {
        const next = name.trim();
        if (!isRestVariableName(next)) {
            return this.translateService.instant('presenter.rest-api.program.variableNameInvalid');
        }
        const current = this.contributedNode?.parameters?.variable;
        const ownName = isVariableDeclaration(current) ? current.name : '';
        const taken = this.variables.some((variable) => variable.name === next && variable.isDeleted !== true);
        if (next !== ownName && taken) {
            return this.translateService.instant('presenter.rest-api.program.variableNameTaken');
        }
        return null;
    };

    private variables: VariableDescriptionWithReference[] = [];
    private destroyed = false;
    private variablesSubscription?: Subscription;
    private watchedPresenter?: ProgramPresenterAPI;
    private resolvedReferenceName = '';
    private serverOptionsKey = '';
    private commandOptionsKey = '';
    private variableOptionsKey = '';

    protected readonly translateService = inject(TranslateService);
    protected readonly cd = inject(ChangeDetectorRef);
    private readonly elementRef = inject(ElementRef<HTMLElement>);

    constructor() {
        document.addEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        this.variablesSubscription?.unsubscribe();
        document.removeEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    /**
     * A program-node menu parked in the sidebar's panel is clipped, so the list never appears.
     * For the open that follows a press in this row, leave only the page panel.
     */
    private readonly claimPageDropdownPanel = claimPageDropdownPanel(() => this.elementRef.nativeElement);

    async ngOnChanges(changes: SimpleChanges): Promise<void> {
        if (changes.contributedNode) {
            this.ensureShape();
            this.syncVariableOptions();
            this.refreshVariableCreateLabel();
        }
        this.updateLanguage(changes);
        if ((changes.presenterAPI || changes.contributedNode) && this.presenterAPI && this.contributedNode) {
            await this.refresh();
        }
    }

    get selectedConnection(): RestConnection | undefined {
        const connectionId = this.contributedNode?.parameters?.connectionId;
        if (!connectionId) {
            return undefined;
        }
        return this.connections.find((connection) => connection.id === connectionId);
    }

    get serverSelection(): string | null {
        return this.contributedNode?.parameters?.connectionId || null;
    }

    get commandSelection(): string | null {
        const commandId = this.contributedNode?.parameters?.commandId;
        if (commandId === null || commandId === undefined) {
            return null;
        }
        return commandId === CUSTOM_COMMAND_ID ? CUSTOM_OPTION_VALUE : commandId;
    }

    get showCustomFields(): boolean {
        return this.contributedNode?.parameters?.commandId === CUSTOM_COMMAND_ID;
    }

    /** Name of the variable that receives the response. A reference is resolved from the program variable list. */
    get variableSelection(): string | null {
        const name = this.currentVariableName();
        return name || null;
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

    /**
     * A row has room for one text field. A command that needs more than one, such as Display popup
     * or Is licensed, edits them in a dialog opened by a ... button, so the row never has to scroll.
     */
    get fieldsInDialog(): boolean {
        return this.pathFields.length + this.bodyFields.length > 1;
    }

    /** Mission id asked for when Enqueue mission is selected. */
    get showMissionField(): boolean {
        const command = this.selectedSavedCommand();
        return !!command && commandAsksForMission(command);
    }

    /** Typed id, or the current name of the chosen string variable. */
    get missionInput(): TabInputValue {
        const mission = this.contributedNode?.parameters?.mission;
        if (mission?.selectedType === 'VARIABLE') {
            const referenced = mission.variable
                ? this.variables.find((item) => item.reference?.id === mission.variable?.id)?.name
                : undefined;
            return { selectedType: 'VARIABLE', value: referenced || mission.value };
        }
        return { selectedType: 'VALUE', value: this.missionId };
    }

    get missionId(): string {
        const mission = this.contributedNode?.parameters?.mission;
        if (mission?.selectedType === 'VALUE') {
            return mission.value;
        }
        if (mission?.selectedType === 'VARIABLE') {
            return '';
        }
        return missionIdFromBody(this.contributedNode?.parameters?.body ?? '');
    }

    selectServer(event: unknown): Promise<void> | void {
        const connectionId = optionValue(event);
        const parameters = this.contributedNode?.parameters;
        if (!connectionId || !parameters || connectionId === parameters.connectionId) {
            return;
        }
        const next = this.connections.find((connection) => connection.id === connectionId);
        parameters.connectionId = connectionId;
        parameters.commandId = commandIdAfterServerChange(parameters.commandId, next);
        this.syncDropdownOptions();
        return this.saveNode();
    }

    selectCommand(event: unknown): Promise<void> | void {
        const selected = optionValue(event);
        const parameters = this.contributedNode?.parameters;
        if (selected === undefined || !parameters) {
            return;
        }
        const commandId = selected === CUSTOM_OPTION_VALUE ? CUSTOM_COMMAND_ID : selected;
        if (commandId === parameters.commandId) {
            return;
        }
        parameters.commandId = commandId;
        parameters.bodyFields = undefined;
        parameters.pathFields = undefined;
        if (commandId !== CUSTOM_COMMAND_ID) {
            const command = this.selectedConnection?.commands.find((item) => item.id === commandId);
            const pathFields = command ? commandPathFields(command) : [];
            if (pathFields.length > 0) {
                parameters.pathFields = {};
                for (const field of pathFields) {
                    parameters.pathFields[field.key] = { selectedType: 'VALUE', value: '' };
                }
                parameters.body = '';
            }
            const fields = command ? commandBodyFields(command) : [];
            if (command && fields.length > 0) {
                const defaults = commandBodyFieldDefaults(command);
                parameters.bodyFields = {};
                for (const field of fields) {
                    parameters.bodyFields[field.key] = { selectedType: 'VALUE', value: defaults[field.key] ?? '' };
                }
                parameters.body = commandBodyFromValues(command, defaults);
            } else if (command && commandAsksForMission(command)) {
                parameters.body = '';
                parameters.mission = { selectedType: 'VALUE', value: '' };
            }
        }
        this.syncDropdownOptions();
        return this.saveNode();
    }

    /**
     * Edit every path and body part of the selected command in one dialog.
     * Nothing is stored unless the dialog is confirmed. All parts are then saved together.
     */
    async openCommandFieldsDialog(): Promise<void> {
        const dialogService = this.presenterAPI?.dialogService;
        if (!this.contributedNode?.parameters || !dialogService) {
            return;
        }
        const pathFields = this.pathFields;
        const bodyFields = this.bodyFields;
        const data: CommandFieldsDialogModel = {
            pathFields: pathFields.map((field) => ({ key: field.key, label: this.fieldLabel(field.key), input: this.pathFieldInput(field) })),
            bodyFields: bodyFields.map((field) => ({ key: field.key, label: this.bodyFieldLabel(field), input: this.bodyFieldInput(field) })),
            variables: this.missionVariables,
            disabledTabs: this.missionDisabledTabs,
        };
        const closed = await dialogService.openCustomDialog<CommandFieldsDialogModel>(COMMAND_FIELDS_DIALOG_TAG, data, {
            icon: 'pencil',
            title: this.translateService.instant('presenter.rest-api.program.configureTitleCommand'),
            dialogSize: 'DEFAULT',
            confirmText: this.translateService.instant('presenter.rest-api.program.configureConfirm'),
            raiseForKeyboard: false,
        });
        const result = closed?.returnData;
        if (closed?.reason !== CloseReason.CONFIRMED || !result) {
            return;
        }
        let changed = false;
        for (const field of pathFields) {
            const edited = result.pathFields?.find((item) => item.key === field.key);
            changed = (edited ? this.applyPathField(field, edited.input) : false) || changed;
        }
        for (const field of bodyFields) {
            const edited = result.bodyFields?.find((item) => item.key === field.key);
            changed = (edited ? this.applyBodyField(field, edited.input) : false) || changed;
        }
        if (changed) {
            await this.saveNode();
        }
    }

    /**
     * Edit the Custom request in a dialog. The row has no room for a method, a path, and a body.
     * Nothing is stored unless the dialog is confirmed with a valid method.
     */
    async openCustomRequestDialog(): Promise<void> {
        const parameters = this.contributedNode?.parameters;
        const dialogService = this.presenterAPI?.dialogService;
        if (!parameters || !dialogService) {
            return;
        }
        const closed = await dialogService.openCustomDialog<CustomRequestDialogModel>(
            CUSTOM_REQUEST_DIALOG_TAG,
            { method: parameters.method, path: parameters.path, body: parameters.body },
            {
                icon: 'pencil',
                title: this.translateService.instant('presenter.rest-api.program.configureTitle'),
                dialogSize: 'DEFAULT',
                confirmText: this.translateService.instant('presenter.rest-api.program.configureConfirm'),
                raiseForKeyboard: false,
            },
        );
        const result = closed?.returnData;
        if (closed?.reason !== CloseReason.CONFIRMED || !result || !isHttpMethod(result.method)) {
            return;
        }
        parameters.method = result.method;
        parameters.path = result.path;
        parameters.body = result.body;
        await this.saveNode();
    }

    /** Typed text or a string variable for one part of the body. */
    bodyFieldInput(field: CommandBodyField): TabInputValue {
        const stored = this.contributedNode?.parameters?.bodyFields?.[field.key];
        if (stored?.selectedType === 'VARIABLE') {
            const referenced = stored.variable
                ? this.variables.find((item) => item.reference?.id === stored.variable?.id)?.name
                : undefined;
            return { selectedType: 'VARIABLE', value: referenced || stored.value };
        }
        return { selectedType: 'VALUE', value: stored?.selectedType === 'VALUE' ? stored.value : '' };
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
        const stored = this.contributedNode?.parameters?.pathFields?.[field.key];
        if (stored?.selectedType === 'VARIABLE') {
            const referenced = stored.variable
                ? this.variables.find((item) => item.reference?.id === stored.variable?.id)?.name
                : undefined;
            return { selectedType: 'VARIABLE', value: referenced || stored.value };
        }
        return { selectedType: 'VALUE', value: stored?.selectedType === 'VALUE' ? stored.value : '' };
    }

    /** Typed text or a string variable for one `{name}` in the path. */
    setPathField(field: CommandPathField, input: TabInputValue): Promise<void> | void {
        if (this.applyPathField(field, input)) {
            return this.saveNode();
        }
    }

    /** Store one path part on the node without saving. Returns false when the input is not usable. */
    private applyPathField(field: CommandPathField, input: TabInputValue): boolean {
        const parameters = this.contributedNode?.parameters;
        if (!parameters || (input.selectedType !== 'VALUE' && input.selectedType !== 'VARIABLE')) {
            return false;
        }
        const fields = { ...(parameters.pathFields ?? {}) };
        if (input.selectedType === 'VARIABLE') {
            const variable = this.variables.find((item) => item.name === String(input.value) && isListedVariable(item));
            if (!variable?.reference?.id) {
                return false;
            }
            fields[field.key] = { selectedType: 'VARIABLE', value: variable.name, variable: referenceTo(variable.reference.id) };
        } else {
            fields[field.key] = { selectedType: 'VALUE', value: String(input.value) };
        }
        parameters.pathFields = fields;
        return true;
    }

    /**
     * Store typed text, or a string variable, for one body part.
     * Typed parts are written into `body`. A variable is joined in when the program runs.
     */
    setBodyField(field: CommandBodyField, input: TabInputValue): Promise<void> | void {
        if (this.applyBodyField(field, input)) {
            return this.saveNode();
        }
    }

    /** Store one body part on the node and rebuild `body`, without saving. Returns false when the input is not usable. */
    private applyBodyField(field: CommandBodyField, input: TabInputValue): boolean {
        const parameters = this.contributedNode?.parameters;
        const command = this.selectedSavedCommand();
        if (!parameters || !command || (input.selectedType !== 'VALUE' && input.selectedType !== 'VARIABLE')) {
            return false;
        }
        const fields = { ...(parameters.bodyFields ?? {}) };
        if (input.selectedType === 'VARIABLE') {
            const variable = this.variables.find((item) => item.name === String(input.value) && isListedVariable(item));
            if (!variable?.reference?.id) {
                return false;
            }
            fields[field.key] = { selectedType: 'VARIABLE', value: variable.name, variable: referenceTo(variable.reference.id) };
        } else {
            fields[field.key] = { selectedType: 'VALUE', value: String(input.value) };
        }
        parameters.bodyFields = fields;
        const values: Record<string, string> = {};
        let variable = false;
        for (const part of commandBodyFields(command)) {
            const stored = fields[part.key];
            if (stored?.selectedType === 'VARIABLE') {
                variable = true;
            } else {
                values[part.key] = stored?.selectedType === 'VALUE' ? stored.value : '';
            }
        }
        parameters.body = variable ? '' : commandBodyFromValues(command, values);
        return true;
    }

    /**
     * Store a typed mission id, or a string variable whose value is the id when the program runs.
     * A blank id clears the mission. An unknown or non-string variable is ignored.
     */
    setMission(input: TabInputValue): Promise<void> | void {
        const parameters = this.contributedNode?.parameters;
        if (!parameters || (input.selectedType !== 'VALUE' && input.selectedType !== 'VARIABLE')) {
            return;
        }
        if (input.selectedType === 'VARIABLE') {
            const variable = this.variables.find((item) => item.name === String(input.value) && isListedVariable(item));
            if (!variable?.reference?.id) {
                return;
            }
            parameters.mission = { selectedType: 'VARIABLE', value: variable.name, variable: referenceTo(variable.reference.id) };
            parameters.body = '';
        } else {
            const missionId = String(input.value).trim();
            parameters.mission = { selectedType: 'VALUE', value: missionId };
            parameters.body = missionId ? enqueueMissionBody(missionId) : '';
        }
        return this.saveNode();
    }

    private selectedSavedCommand() {
        const commandId = this.contributedNode?.parameters?.commandId;
        if (!commandId || commandId === CUSTOM_COMMAND_ID) {
            return undefined;
        }
        return this.selectedConnection?.commands.find((item) => item.id === commandId);
    }

    /**
     * Point this node at a string variable that already exists.
     * The variable this node itself declared stays a declaration, so the node keeps ownership of it.
     */
    selectVariable(event: unknown): Promise<void> | void {
        const name = optionValue(event);
        const parameters = this.contributedNode?.parameters;
        if (!name || !parameters || name === this.currentVariableName()) {
            return;
        }
        const selected = this.variables.find((variable) => variable.name === name && isListedVariable(variable));
        if (!selected?.reference?.id) {
            return;
        }
        const current = parameters.variable;
        if (isVariableDeclaration(current) && current.id === selected.reference.id) {
            return;
        }
        parameters.variable = referenceTo(selected.reference.id);
        this.resolvedReferenceName = selected.name;
        this.syncVariableOptions();
        this.refreshVariableCreateLabel();
        return this.saveNode();
    }

    /**
     * Rename the variable this node declares, or create a new string variable when the node
     * currently points at a variable declared elsewhere. Matches the assignment node's New / Rename action.
     */
    async createVariable(name: unknown): Promise<void> {
        const next = typeof name === 'string' ? name.trim() : '';
        const parameters = this.contributedNode?.parameters;
        if (!next || !parameters || !this.presenterAPI || (await this.variableNameValidator(next))) {
            return;
        }
        const current = parameters.variable;
        const updated = isVariableDeclaration(current) && current.name.trim()
            ? await this.presenterAPI.variableService.renameVariable(current, next)
            : await this.presenterAPI.variableService.createVariable(next, 'string');
        if (!updated) {
            return;
        }
        parameters.variable = updated;
        this.resolvedReferenceName = '';
        this.syncVariableOptions();
        this.refreshVariableCreateLabel();
        await this.saveNode();
    }

    /** The create action renames an owned variable and creates a new one when the selection is a reference. */
    refreshVariableCreateLabel(): void {
        const renaming = isVariableDeclaration(this.contributedNode?.parameters?.variable);
        this.variableCreateLabel = this.translateService.instant(
            renaming ? 'presenter.rest-api.program.renameVariable' : 'presenter.rest-api.program.newVariable',
        );
        this.variableCreateIcon = renaming ? 'pencil' : 'plus';
    }

    async saveNode(): Promise<void> {
        this.cd.detectChanges();
        if (this.presenterAPI && this.contributedNode) {
            await this.presenterAPI.programNodeService.updateNode(this.contributedNode);
        }
    }

    private async refresh(): Promise<void> {
        this.watchVariables();
        await this.loadConnections();
        await this.ensureVariable();
        await this.resolveReferenceName();
        this.syncVariableOptions();
        this.refreshVariableCreateLabel();
        this.cd.detectChanges();
    }

    private async loadConnections(): Promise<void> {
        try {
            const node = (await this.presenterAPI.applicationService.getApplicationNode(
                REST_API_APPLICATION_NODE_TYPE,
            )) as RestApiApplicationNodeNode;
            this.connections = Array.isArray(node?.connections) ? node.connections : [];
        } catch {
            this.connections = [];
        }
        this.syncDropdownOptions();
    }

    private async ensureVariable(): Promise<void> {
        const parameters = this.contributedNode?.parameters;
        if (!parameters || !this.presenterAPI) {
            return;
        }
        if (isVariableReference(parameters.variable) && parameters.variable.id) {
            return;
        }
        if (isVariableDeclaration(parameters.variable) && parameters.variable.name.trim()) {
            return;
        }
        const created = await this.presenterAPI.variableService.createVariable('response', 'string');
        parameters.variable = created;
        await this.saveNode();
    }

    private watchVariables(): void {
        if (!this.presenterAPI || this.watchedPresenter === this.presenterAPI) {
            return;
        }
        this.variablesSubscription?.unsubscribe();
        this.watchedPresenter = this.presenterAPI;
        if (typeof this.presenterAPI.variableService?.variables !== 'function') {
            return;
        }
        this.variablesSubscription = this.presenterAPI.variableService.variables().subscribe((variables) => {
            if (this.destroyed) {
                return;
            }
            this.variables = Array.isArray(variables) ? variables : [];
            this.syncVariableOptions();
            this.cd.detectChanges();
        });
    }

    private async resolveReferenceName(): Promise<void> {
        const variable = this.contributedNode?.parameters?.variable;
        if (!isVariableReference(variable) || !this.presenterAPI) {
            this.resolvedReferenceName = '';
            return;
        }
        const known = this.variables.find((item) => item.reference?.id === variable.id);
        if (known) {
            this.resolvedReferenceName = known.name;
            return;
        }
        try {
            const description = await this.presenterAPI.variableService.getVariableDescription(variable);
            this.resolvedReferenceName = description?.name ?? '';
        } catch {
            this.resolvedReferenceName = '';
        }
    }

    private ensureShape(): void {
        if (!this.contributedNode || hasRestProgramParameters(this.contributedNode)) {
            return;
        }
        const existing = this.contributedNode.parameters?.variable;
        const variable = isVariableDeclaration(existing) ? existing : BLANK_VARIABLE;
        const normalized = normalizeRestProgramNode(this.contributedNode, variable);
        this.contributedNode.type = normalized.type;
        this.contributedNode.version = normalized.version;
        this.contributedNode.allowsChildren = false;
        this.contributedNode.lockChildren = false;
        this.contributedNode.parameters = normalized.parameters;
    }

    private currentVariableName(): string {
        const variable = this.contributedNode?.parameters?.variable;
        if (isVariableDeclaration(variable)) {
            return variable.name.trim();
        }
        if (isVariableReference(variable)) {
            return this.variables.find((item) => item.reference?.id === variable.id)?.name ?? this.resolvedReferenceName;
        }
        return '';
    }

    /** Same array until the string variables, or the selected name, actually change. */
    private syncVariableOptions(): void {
        const selectedName = this.currentVariableName();
        const variable = this.contributedNode?.parameters?.variable;
        const listed = this.variables.filter((item) => isListedVariable(item));
        const key = `${selectedName}\u0000${listed
            .map((item) => `${item.name}\u0000${item.reference?.id ?? ''}\u0000${item.valueType}\u0000${item.programNodeMetadata?.isSuppressed === true}`)
            .join('\n')}`;
        if (key === this.variableOptionsKey) {
            return;
        }
        this.variableOptionsKey = key;
        const options: DropdownOption[] = listed.map((item) => ({
            label: item.name,
            value: item.name,
            invalid: item.programNodeMetadata?.isSuppressed === true,
        }));
        if (selectedName && !options.some((option) => option.value === selectedName)) {
            const owned = isVariableDeclaration(variable) && variable.name === selectedName && variable.valueType === 'string';
            options.push({ label: selectedName, value: selectedName, invalid: !owned });
        }
        this.variableOptions = options;
        this.missionVariables = listed.map((item) => ({
            name: item.name,
            valueType: 'string',
            suppressed: item.programNodeMetadata?.isSuppressed === true,
        }));
    }

    private updateLanguage(changes: SimpleChanges): void {
        if (!changes?.robotSettings) {
            return;
        }
        if (!changes.robotSettings.currentValue) {
            return;
        }

        if (changes.robotSettings.isFirstChange()) {
            if (changes.robotSettings.currentValue) {
                this.translateService.use(changes.robotSettings.currentValue.language);
            }
            this.translateService.setDefaultLang('en');
        }

        this.translateService
            .use(changes.robotSettings.currentValue.language)
            .pipe(first())
            .subscribe(() => {
                this.syncDropdownOptions();
                this.refreshVariableCreateLabel();
                this.cd.detectChanges();
            });
    }

    /** Same arrays until the servers or the selected server's commands actually change. */
    private syncDropdownOptions(): void {
        const serverKey = this.connections
            .map((connection) => `${connection.id}\u0000${connection.name}\u0000${connection.host}`)
            .join('\n');
        if (serverKey !== this.serverOptionsKey) {
            this.serverOptionsKey = serverKey;
            this.serverOptions = this.connections.map((connection) => ({
                label: connection.name || connection.host || connection.id,
                value: connection.id,
            }));
        }

        const connection = this.selectedConnection;
        const customLabel = this.translateService.instant('presenter.rest-api.program.custom');
        const enabled = (connection?.commands ?? []).filter((command) => command.enabled);
        const selectedId = this.contributedNode?.parameters?.commandId;
        const selected = connection?.commands.find((command) => command.id === selectedId);
        const invalid = selected && !selected.enabled ? `${selected.id}\u0000${selected.name}` : '';
        const commandKey = `${connection?.id ?? ''}\u0000${customLabel}\u0000${invalid}\u0000${enabled
            .map((command) => `${command.id}\u0000${command.name}`)
            .join('\n')}`;
        if (commandKey === this.commandOptionsKey) {
            return;
        }
        this.commandOptionsKey = commandKey;
        const options: DropdownOption[] = enabled.map((command) => ({ label: command.name, value: command.id }));
        if (selected && !selected.enabled) {
            options.push({ label: selected.name, value: selected.id, invalid: true });
        }
        options.push({ label: customLabel, value: CUSTOM_OPTION_VALUE });
        this.commandOptions = options;
    }
}

/** The response is text, so only string variables can receive it. */
function isListedVariable(variable: VariableDescriptionWithReference): boolean {
    return variable.valueType === 'string' && variable.isDeleted !== true;
}

function referenceTo(id: string): VariableReference {
    return { id, _IDENTIFIER: 'VariableReference' };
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
