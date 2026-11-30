import {
    AdvancedTranslatedProgramLabel,
    isVariableDeclaration,
    isVariableReference,
    ScriptBuilder,
    ValidationResponse,
    VariableDeclaration,
    VariableReference,
} from '@universal-robots/contribution-api';
import { REST_API_RPC_VARIABLE } from '../../backend/register-connections';
import {
    commandAsksForMission,
    commandBodyFields,
    commandBodyScript,
    commandBodyVariableName,
    commandPathFields,
    commandPathScript,
    enqueueMissionBody,
    LiteralOrVariable,
    missionIdFromBody,
    savedCommandRequestBody,
} from '../../models/connection-catalog';
import { quoteUrScriptString } from '../../models/urscript-string';
import { HttpMethod, RestCommand, RestConnection } from '../../models/rest-connection';
import {
    CUSTOM_COMMAND_ID,
    MissionSelection,
    REST_API_PROGRAM_NODE_TYPE,
    RestApiProgramNodeNode,
    RestApiProgramNodeParameters,
} from './REST-API-program-node.node';

export const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

/** Shown in the program tree for the Custom choice. Catalog command names are English as well. */
export const CUSTOM_COMMAND_LABEL = 'Custom';

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Name and type of a referenced variable, looked up when the node is checked or generated. */
export interface ResolvedProgramVariable {
    name: string;
    valueType: VariableDeclaration['valueType'];
    isDeleted?: boolean;
    isSuppressed?: boolean;
}

export function isRestVariableName(name: string): boolean {
    return VARIABLE_NAME.test(name);
}

const PROGRAM_NODE_LABEL = 'program-node-labels.REST-API-program-node';

export function isHttpMethod(value: unknown): value is HttpMethod {
    return typeof value === 'string' && (HTTP_METHODS as readonly string[]).includes(value);
}

export function isCustomCommand(commandId: string | null | undefined): boolean {
    return commandId === CUSTOM_COMMAND_ID;
}

/**
 * Keep Custom, and keep a saved command that exists on the newly selected server.
 * A command from the previous server is cleared so the dropdown does not keep it.
 */
export function commandIdAfterServerChange(
    commandId: string | null | undefined,
    connection: RestConnection | undefined,
): string | null {
    if (isCustomCommand(commandId)) {
        return CUSTOM_COMMAND_ID;
    }
    if (commandId && connection?.commands.some((command) => command.id === commandId)) {
        return commandId;
    }
    return null;
}

export function validateRestProgramNode(
    node: RestApiProgramNodeNode,
    connections: readonly RestConnection[],
    resolved?: ResolvedProgramVariable,
    resolvedMission?: ResolvedProgramVariable,
    resolvedFields?: Readonly<Record<string, ResolvedProgramVariable | undefined>>,
): ValidationResponse {
    const parameters = node?.parameters;
    const variableError = variableProblem(parameters?.variable, resolved);
    if (variableError) {
        return invalid(variableError);
    }

    const connection = findConnection(connections, parameters.connectionId);
    if (!connection) {
        return invalid('Select a server');
    }

    if (parameters.commandId === null || parameters.commandId === undefined) {
        return invalid('Select a command');
    }

    if (isCustomCommand(parameters.commandId)) {
        if (!parameters.path?.trim()) {
            return invalid('Enter a path');
        }
        return { isValid: true };
    }

    const command = findCommand(connection, parameters.commandId);
    if (!command) {
        return invalid('Select a command');
    }
    if (!command.enabled) {
        return invalid('Command is turned off');
    }
    if (commandAsksForMission(command)) {
        const missionProblem = missionProblemMessage(parameters, resolvedMission);
        if (missionProblem) {
            return invalid(missionProblem);
        }
    }
    const bodyVariable = commandBodyVariableName(command);
    if (bodyVariable && !isRestVariableName(bodyVariable)) {
        return invalid('Select a string variable');
    }
    const fieldProblem = bodyFieldProblem(command, parameters, resolvedFields);
    if (fieldProblem) {
        return invalid(fieldProblem);
    }
    const pathProblem = pathFieldProblem(command, parameters, resolvedFields);
    if (pathProblem) {
        return invalid(pathProblem);
    }
    return { isValid: true };
}

export function restProgramNodeLabel(
    node: RestApiProgramNodeNode,
    connections: readonly RestConnection[],
    resolved?: ResolvedProgramVariable,
): AdvancedTranslatedProgramLabel {
    const parameters = node?.parameters;
    const connection = findConnection(connections, parameters?.connectionId ?? '');
    return [
        {
            type: 'primary',
            translationKey: `${PROGRAM_NODE_LABEL}.nodeTitle`,
            interpolateParams: {
                variable: assignedVariableName(parameters?.variable, resolved),
            },
        },
        {
            type: 'secondary',
            translationKey: `${PROGRAM_NODE_LABEL}.subTitle`,
            interpolateParams: {
                server: connection?.name ?? '',
                command: commandLabel(parameters, connection),
            },
        },
    ];
}

/**
 * Assign the response to the string variable.
 * A saved command passes the command id and leaves method and path empty.
 * Load program and a user-written command pass the body saved on the node.
 * Enqueue mission passes `{"mission_id":"..."}` for a typed id, or builds that JSON from a string variable.
 * Every other saved command passes an empty body.
 * Custom passes the typed method, path, and body with an empty command id.
 * An invalid node emits nothing.
 */
export function generateRestProgramScript(
    node: RestApiProgramNodeNode,
    connections: readonly RestConnection[],
    resolved?: ResolvedProgramVariable,
    resolvedMission?: ResolvedProgramVariable,
    resolvedFields?: Readonly<Record<string, ResolvedProgramVariable | undefined>>,
): ScriptBuilder {
    const builder = new ScriptBuilder();
    const parameters = node?.parameters;
    if (!parameters?.variable || !validateRestProgramNode(node, connections, resolved, resolvedMission, resolvedFields).isValid) {
        return builder;
    }

    const variableName = assignedVariableName(parameters.variable, resolved);
    const call = isCustomCommand(parameters.commandId)
        ? requestCall(parameters.connectionId, CUSTOM_COMMAND_ID, parameters.method, parameters.path, parameters.body ?? '')
        : savedCommandCall(parameters, connections, resolvedMission, resolvedFields);
    builder.assign(variableName, call);
    return builder;
}

/**
 * Declare the result variable as a global set to an empty string before the program starts.
 * Without this the variable only exists once the node has run, so it is missing from the sidebar variable list.
 * A node whose variable is missing, deleted, suppressed, or not a valid string variable emits nothing.
 */
export function generateRestProgramPreamble(node: RestApiProgramNodeNode, resolved?: ResolvedProgramVariable): ScriptBuilder {
    const builder = new ScriptBuilder();
    const variable = node?.parameters?.variable;
    if (!variable || variableProblem(variable, resolved)) {
        return builder;
    }
    builder.globalVariable(assignedVariableName(variable, resolved), '""');
    return builder;
}

/** Fill in anything an older node did not store. A declaration already on the node is kept. */
export function normalizeRestProgramNode(loadedNode: ProgramNodeLike, variable: VariableDeclaration): RestApiProgramNodeNode {
    const parameters = (loadedNode?.parameters ?? {}) as Partial<RestApiProgramNodeParameters>;
    const existing = parameters.variable;
    const storedFields = copySelections(parameters.bodyFields);
    const storedPathFields = copySelections(parameters.pathFields);
    return {
        type: REST_API_PROGRAM_NODE_TYPE,
        version: '1.0.1',
        lockChildren: false,
        allowsChildren: false,
        parameters: {
            connectionId: typeof parameters.connectionId === 'string' ? parameters.connectionId : '',
            commandId: normalizeCommandId(parameters.commandId),
            method: isHttpMethod(parameters.method) ? parameters.method : 'GET',
            path: typeof parameters.path === 'string' ? parameters.path : '',
            body: typeof parameters.body === 'string' ? parameters.body : '',
            ...(storedFields ? { bodyFields: storedFields } : {}),
            ...(storedPathFields ? { pathFields: storedPathFields } : {}),
            variable: isStoredVariable(existing) ? existing : variable,
        },
    };
}

export function hasRestProgramParameters(node: { parameters?: Partial<RestApiProgramNodeParameters> } | undefined): boolean {
    const parameters = node?.parameters;
    return !!parameters
        && typeof parameters.connectionId === 'string'
        && (parameters.commandId === null || typeof parameters.commandId === 'string')
        && isHttpMethod(parameters.method)
        && typeof parameters.path === 'string'
        && typeof parameters.body === 'string'
        && isStoredVariable(parameters.variable);
}

function isStoredVariable(variable: unknown): variable is VariableDeclaration | VariableReference {
    return isVariableDeclaration(variable) || isVariableReference(variable);
}

/** The name written on the left of the assignment. A reference has no name of its own. */
export function assignedVariableName(
    variable: VariableDeclaration | VariableReference | undefined,
    resolved?: ResolvedProgramVariable,
): string {
    if (isVariableDeclaration(variable)) {
        return variable.name.trim();
    }
    if (isVariableReference(variable)) {
        return resolved?.name.trim() ?? '';
    }
    return '';
}

function variableProblem(
    variable: VariableDeclaration | VariableReference | undefined,
    resolved: ResolvedProgramVariable | undefined,
): string | undefined {
    if (isVariableReference(variable)) {
        if (!resolved || resolved.isDeleted || !resolved.name.trim()) {
            return 'Select a variable';
        }
        if (resolved.isSuppressed) {
            return 'Variable is suppressed';
        }
        if (resolved.valueType !== 'string') {
            return 'Select a string variable';
        }
    } else if (!isVariableDeclaration(variable)) {
        return 'Enter a variable name';
    } else if (variable.valueType !== 'string') {
        return 'Select a string variable';
    }
    if (!isRestVariableName(assignedVariableName(variable, resolved))) {
        return 'Enter a variable name';
    }
    return undefined;
}

interface ProgramNodeLike {
    parameters?: Partial<RestApiProgramNodeParameters>;
}

function savedCommandCall(
    parameters: RestApiProgramNodeParameters,
    connections: readonly RestConnection[],
    resolvedMission?: ResolvedProgramVariable,
    resolvedFields?: Readonly<Record<string, ResolvedProgramVariable | undefined>>,
): string {
    const command = findCommand(findConnection(connections, parameters.connectionId), parameters.commandId ?? '');
    if (command && commandAsksForMission(command)) {
        return requestCallWithBody(parameters.connectionId, parameters.commandId ?? '', missionBodyExpression(parameters, resolvedMission));
    }
    const bodyVariable = command ? commandBodyVariableName(command) : '';
    const pathFields = command ? commandPathFields(command) : [];
    if (command && pathFields.length > 0 && parameters.pathFields) {
        const inputs: Record<string, LiteralOrVariable> = {};
        const names: Record<string, string> = {};
        for (const field of pathFields) {
            const stored = parameters.pathFields[field.key];
            inputs[field.key] = stored?.selectedType === 'VARIABLE'
                ? { selectedType: 'VARIABLE', value: stored.value }
                : { selectedType: 'VALUE', value: stored?.selectedType === 'VALUE' ? stored.value : '' };
            names[field.key] = resolvedFields?.[field.key]?.name.trim() ?? '';
        }
        return requestCallWithPath(
            parameters.connectionId,
            parameters.commandId ?? '',
            commandPathScript(command, inputs, names),
            bodyVariable || undefined,
        );
    }
    if (command && commandBodyFields(command).length > 0 && parameters.bodyFields) {
        const inputs: Record<string, LiteralOrVariable> = {};
        const names: Record<string, string> = {};
        for (const field of commandBodyFields(command)) {
            const stored = parameters.bodyFields[field.key];
            inputs[field.key] = stored?.selectedType === 'VARIABLE'
                ? { selectedType: 'VARIABLE', value: stored.value }
                : { selectedType: 'VALUE', value: stored?.selectedType === 'VALUE' ? stored.value : '' };
            names[field.key] = resolvedFields?.[field.key]?.name.trim() ?? '';
        }
        return requestCallWithBody(parameters.connectionId, parameters.commandId ?? '', commandBodyScript(command, inputs, names));
    }
    if (bodyVariable) {
        return requestCallWithBody(parameters.connectionId, parameters.commandId ?? '', bodyVariable);
    }
    const body = command ? savedCommandRequestBody(command, parameters.body ?? '') : '';
    return requestCall(parameters.connectionId, parameters.commandId ?? '', '', '', body);
}

function bodyFieldProblem(
    command: RestCommand,
    parameters: RestApiProgramNodeParameters,
    resolvedFields: Readonly<Record<string, ResolvedProgramVariable | undefined>> | undefined,
): string | undefined {
    if (!parameters.bodyFields) {
        return undefined;
    }
    for (const field of commandBodyFields(command)) {
        const stored = parameters.bodyFields[field.key];
        if (!stored || stored.selectedType !== 'VARIABLE') {
            continue;
        }
        const resolved = resolvedFields?.[field.key];
        if (!isVariableReference(stored.variable) || !resolved || resolved.isDeleted || !resolved.name.trim()) {
            return 'Select a string variable';
        }
        if (resolved.isSuppressed || resolved.valueType !== 'string' || !isRestVariableName(resolved.name.trim())) {
            return 'Select a string variable';
        }
    }
    return undefined;
}

function pathFieldProblem(
    command: RestCommand,
    parameters: RestApiProgramNodeParameters,
    resolvedFields: Readonly<Record<string, ResolvedProgramVariable | undefined>> | undefined,
): string | undefined {
    const fields = commandPathFields(command);
    if (fields.length === 0) {
        return undefined;
    }
    for (const field of fields) {
        const stored = parameters.pathFields?.[field.key];
        if (!stored || stored.selectedType === 'VALUE') {
            if (!stored?.value.trim()) {
                return pathFieldMessage(field.key);
            }
            continue;
        }
        const resolved = resolvedFields?.[field.key];
        if (!isVariableReference(stored.variable) || !resolved || resolved.isDeleted || !resolved.name.trim()) {
            return 'Select a string variable';
        }
        if (resolved.isSuppressed || resolved.valueType !== 'string' || !isRestVariableName(resolved.name.trim())) {
            return 'Select a string variable';
        }
    }
    return undefined;
}

function pathFieldMessage(key: string): string {
    if (key === 'vendor_id') {
        return 'Enter a vendor id';
    }
    if (key === 'product_code') {
        return 'Enter a product code';
    }
    return 'Enter a value';
}

function copySelections(value: unknown): Record<string, MissionSelection> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }
    const next: Record<string, MissionSelection> = {};
    for (const [key, item] of Object.entries(value)) {
        if (!item || typeof item !== 'object') {
            return undefined;
        }
        const selection = item as Partial<MissionSelection>;
        if ((selection.selectedType !== 'VALUE' && selection.selectedType !== 'VARIABLE') || typeof selection.value !== 'string') {
            return undefined;
        }
        next[key] = selection.variable
            ? { selectedType: selection.selectedType, value: selection.value, variable: selection.variable }
            : { selectedType: selection.selectedType, value: selection.value };
    }
    return next;
}

/** A typed id is one string. A variable is joined in at runtime: `{"mission_id":"` + name + `"}`. */
function missionBodyExpression(parameters: RestApiProgramNodeParameters, resolvedMission?: ResolvedProgramVariable): string {
    const mission = readMission(parameters);
    if (mission.selectedType === 'VARIABLE') {
        const name = (resolvedMission?.name ?? '').trim();
        return `${quoteUrScriptString('{"mission_id":"')}+${name}+${quoteUrScriptString('"}')}`;
    }
    return quoteUrScriptString(enqueueMissionBody(mission.value.trim()));
}

function readMission(parameters: RestApiProgramNodeParameters): MissionSelection {
    const mission = parameters.mission;
    if (mission && (mission.selectedType === 'VALUE' || mission.selectedType === 'VARIABLE') && typeof mission.value === 'string') {
        return mission;
    }
    return { selectedType: 'VALUE', value: missionIdFromBody(parameters.body ?? '') };
}

function missionProblemMessage(parameters: RestApiProgramNodeParameters, resolvedMission?: ResolvedProgramVariable): string | undefined {
    const mission = readMission(parameters);
    if (mission.selectedType === 'VARIABLE') {
        if (!isVariableReference(mission.variable) || !resolvedMission || resolvedMission.isDeleted || !resolvedMission.name.trim()) {
            return 'Select a string variable';
        }
        if (resolvedMission.isSuppressed) {
            return 'Variable is suppressed';
        }
        if (resolvedMission.valueType !== 'string' || !isRestVariableName(resolvedMission.name.trim())) {
            return 'Select a string variable';
        }
        return undefined;
    }
    if (!mission.value.trim()) {
        return 'Enter a mission';
    }
    return undefined;
}

function requestCallWithBody(connectionId: string, commandId: string, bodyExpression: string): string {
    return `${REST_API_RPC_VARIABLE}.request(${quoteUrScriptString(connectionId)}, ${quoteUrScriptString(commandId)}, "", "", ${bodyExpression})`;
}

/** Saved command whose path is built when the program runs. The body stays the saved one unless an application variable supplies it. */
function requestCallWithPath(connectionId: string, commandId: string, pathExpression: string, bodyExpression = '""'): string {
    return `${REST_API_RPC_VARIABLE}.request(${quoteUrScriptString(connectionId)}, ${quoteUrScriptString(commandId)}, "", ${pathExpression}, ${bodyExpression})`;
}

function requestCall(connectionId: string, commandId: string, method: string, path: string, body: string): string {
    return `${REST_API_RPC_VARIABLE}.request(${quoteUrScriptString(connectionId)}, ${quoteUrScriptString(commandId)}, ${quoteUrScriptString(method)}, ${quoteUrScriptString(path)}, ${quoteUrScriptString(body)})`;
}

function commandLabel(
    parameters: RestApiProgramNodeParameters | undefined,
    connection: RestConnection | undefined,
): string {
    if (!parameters || parameters.commandId === null || parameters.commandId === undefined) {
        return '';
    }
    if (isCustomCommand(parameters.commandId)) {
        return CUSTOM_COMMAND_LABEL;
    }
    return findCommand(connection, parameters.commandId)?.name ?? '';
}

function findConnection(connections: readonly RestConnection[], connectionId: string): RestConnection | undefined {
    if (!connectionId) {
        return undefined;
    }
    return connections.find((connection) => connection.id === connectionId);
}

function findCommand(connection: RestConnection | undefined, commandId: string): RestCommand | undefined {
    if (!connection || !commandId) {
        return undefined;
    }
    return connection.commands.find((command) => command.id === commandId);
}

function normalizeCommandId(commandId: unknown): string | null {
    if (typeof commandId === 'string') {
        return commandId;
    }
    return null;
}

function invalid(errorMessageKey: string): ValidationResponse {
    return { isValid: false, errorMessageKey };
}
