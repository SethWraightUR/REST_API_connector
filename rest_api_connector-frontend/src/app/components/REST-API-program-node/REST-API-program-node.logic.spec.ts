import { isVariableDeclaration, ProgramNode, ScriptBuilder, VariableDeclaration } from '@universal-robots/contribution-api';
import { createConnection, createUserCommand } from '../../models/connection-catalog';
import { quoteUrScriptString } from '../../models/urscript-string';
import { RestCommand, RestConnection } from '../../models/rest-connection';
import {
    commandIdAfterServerChange,
    CUSTOM_COMMAND_LABEL,
    generateRestProgramPreamble,
    generateRestProgramScript,
    normalizeRestProgramNode,
    ResolvedProgramVariable,
    restProgramNodeLabel,
    validateRestProgramNode,
} from './REST-API-program-node.logic';
import {
    CUSTOM_COMMAND_ID,
    REST_API_PROGRAM_NODE_TYPE,
    RestApiProgramNodeNode,
    RestApiProgramNodeParameters,
} from './REST-API-program-node.node';

describe('REST API program node', () => {
    let ur: RestConnection;
    let mir: RestConnection;
    let play: RestCommand;
    let loadProgram: RestCommand;
    let enqueue: RestCommand;

    beforeEach(() => {
        ur = createConnection('ur', { id: 'ur-1', name: 'Robot', host: '10.0.0.8' });
        ur.auth = { type: 'bearer', token: 's3cret-token' };
        play = command(ur, 'play');
        loadProgram = command(ur, 'loadProgram');
        play.enabled = true;
        loadProgram.enabled = true;

        mir = createConnection('mir', { id: 'mir-1', name: 'Cart', host: '10.1.0.4' });
        mir.auth = { type: 'basic', username: 'operator', password: 's3cret-password' };
        enqueue = command(mir, 'enqueueMission');
        enqueue.enabled = true;
    });

    it('assigns a saved command and leaves method, path, and body empty', () => {
        const node = programNode({ connectionId: ur.id, commandId: play.id, body: 'should-not-appear' });

        expect(script(node)).toBe(
            `response = rest_api_rpc.request(${quoteUrScriptString(ur.id)}, ${quoteUrScriptString(play.id)}, "", "", "")`,
        );
        expect(script(node)).not.toContain('s3cret-token');
        expect(script(node)).not.toContain('should-not-appear');
        expect(validateRestProgramNode(node, [ur, mir])).toEqual({ isValid: true });
    });

    it('passes the body saved on the node for load program and enqueue mission', () => {
        const load = programNode({
            connectionId: ur.id,
            commandId: loadProgram.id,
            body: '{"name":"demo.urp"}',
        });
        const mission = programNode({
            connectionId: mir.id,
            commandId: enqueue.id,
            body: '{"mission_id":"m-1"}',
        });

        expect(script(load)).toBe(savedCall(ur.id, loadProgram.id, '{"name":"demo.urp"}'));
        expect(script(mission)).toBe(savedCall(mir.id, enqueue.id, '{"mission_id":"m-1"}'));
        expect(script(mission)).not.toContain('s3cret-password');
        expect(script(mission)).not.toContain('operator');

        const missingMission = programNode({ connectionId: mir.id, commandId: enqueue.id, body: '' });
        expect(validateRestProgramNode(missingMission, [ur, mir])).toEqual({ isValid: false, errorMessageKey: 'Enter a mission' });
        expect(script(missingMission)).toBe('');

        const fromVariable = programNode({
            connectionId: mir.id,
            commandId: enqueue.id,
            body: '',
            mission: {
                selectedType: 'VARIABLE',
                value: 'mission_name',
                variable: { id: 'var-9', _IDENTIFIER: 'VariableReference' },
            },
        });
        const missionVariable: ResolvedProgramVariable = { name: 'mission_name', valueType: 'string' };
        expect(validateRestProgramNode(fromVariable, [ur, mir])).toEqual({ isValid: false, errorMessageKey: 'Select a string variable' });
        expect(validateRestProgramNode(fromVariable, [ur, mir], undefined, { name: 'count', valueType: 'integer' })).toEqual({
            isValid: false,
            errorMessageKey: 'Select a string variable',
        });
        expect(validateRestProgramNode(fromVariable, [ur, mir], undefined, missionVariable)).toEqual({ isValid: true });
        const expression = `${quoteUrScriptString('{"mission_id":"')}+mission_name+${quoteUrScriptString('"}')}`;
        expect(script(fromVariable, [ur, mir], missionVariable)).toBe(
            `response = rest_api_rpc.request(${quoteUrScriptString(mir.id)}, ${quoteUrScriptString(enqueue.id)}, "", "", ${expression})`,
        );
    });

    it('joins a string variable into a popup body and keeps a typed title', () => {
        const popup = command(ur, 'displayPopup');
        popup.enabled = true;
        const node = programNode({
            connectionId: ur.id,
            commandId: popup.id,
            body: '',
            bodyFields: {
                title: { selectedType: 'VALUE', value: 'Hello' },
                message: {
                    selectedType: 'VARIABLE',
                    value: 'note',
                    variable: { id: 'var-9', _IDENTIFIER: 'VariableReference' },
                },
            },
        });
        const note: ResolvedProgramVariable = { name: 'note', valueType: 'string' };

        expect(validateRestProgramNode(node, [ur], undefined, undefined, { message: note })).toEqual({ isValid: true });
        expect(validateRestProgramNode(node, [ur], undefined, undefined, {})).toEqual({
            isValid: false,
            errorMessageKey: 'Select a string variable',
        });
        const expression = `${quoteUrScriptString('{"title":"Hello","message":"')}+note+${quoteUrScriptString('"}')}`;
        expect(script(node, [ur], undefined, { message: note })).toBe(
            `response = rest_api_rpc.request(${quoteUrScriptString(ur.id)}, ${quoteUrScriptString(popup.id)}, "", "", ${expression})`,
        );
    });

    it('fills vendor id and product code into the is licensed path', () => {
        const licensed = command(ur, 'isLicensed');
        licensed.enabled = true;
        const empty = programNode({
            connectionId: ur.id,
            commandId: licensed.id,
            pathFields: {
                vendor_id: { selectedType: 'VALUE', value: '   ' },
                product_code: { selectedType: 'VALUE', value: 'widget' },
            },
        });
        expect(validateRestProgramNode(empty, [ur])).toEqual({ isValid: false, errorMessageKey: 'Enter a vendor id' });
        expect(script(empty)).toBe('');

        const missingProduct = programNode({
            connectionId: ur.id,
            commandId: licensed.id,
            pathFields: {
                vendor_id: { selectedType: 'VALUE', value: 'com.example' },
                product_code: { selectedType: 'VALUE', value: '' },
            },
        });
        expect(validateRestProgramNode(missingProduct, [ur])).toEqual({ isValid: false, errorMessageKey: 'Enter a product code' });

        const node = programNode({
            connectionId: ur.id,
            commandId: licensed.id,
            pathFields: {
                vendor_id: {
                    selectedType: 'VARIABLE',
                    value: 'vendor',
                    variable: { id: 'var-9', _IDENTIFIER: 'VariableReference' },
                },
                product_code: { selectedType: 'VALUE', value: 'widget' },
            },
        });
        const vendor: ResolvedProgramVariable = { name: 'vendor', valueType: 'string' };
        expect(validateRestProgramNode(node, [ur], undefined, undefined, { vendor_id: vendor })).toEqual({ isValid: true });
        const path = `${quoteUrScriptString('/license/v1/license/')}+vendor+${quoteUrScriptString('/widget')}`;
        expect(script(node, [ur], undefined, { vendor_id: vendor })).toBe(
            `response = rest_api_rpc.request(${quoteUrScriptString(ur.id)}, ${quoteUrScriptString(licensed.id)}, "", ${path}, "")`,
        );
        expect(licensed.path).toBe('/license/v1/license/{vendor_id}/{product_code}');
    });

    it('leaves a user-written command body to the saved one, or joins in its application variable', () => {
        const other = createConnection('other', { id: 'other-1', name: 'Hook' });
        const ping = createUserCommand({ id: 'ping', name: 'Ping', method: 'POST', path: '/hook', body: '{"ok":true}' });
        other.commands = [ping];
        const saved = programNode({ connectionId: other.id, commandId: ping.id });
        expect(script(saved, [other])).toBe(savedCall(other.id, ping.id, ''));

        ping.body = '';
        ping.bodyVariable = 'payload';
        expect(script(saved, [other])).toBe(`response = rest_api_rpc.request("other-1", "ping", "", "", payload)`);

        ping.bodyVariable = 'not a name';
        expect(script(saved, [other])).toBe('');
        expect(validateRestProgramNode(saved, [other]).isValid).toBeFalse();
    });

    it('passes a user-written command body and escapes a custom request', () => {
        const other = createConnection('other', { id: 'other-1', name: 'Hook' });
        other.auth = { type: 'apiKey', header: 'X-Token', value: 's3cret-key' };
        const ping = createUserCommand({ id: 'ping', name: 'Ping', method: 'POST', path: '/hook', body: '{"ok":true}' });
        other.commands = [ping];
        const saved = programNode({ connectionId: other.id, commandId: ping.id, body: '{"ok":true}' });

        expect(script(saved, [other])).toBe(savedCall(other.id, ping.id, ''));
        expect(script(saved, [other])).not.toContain('s3cret-key');

        const custom = programNode({
            connectionId: other.id,
            commandId: CUSTOM_COMMAND_ID,
            method: 'POST',
            path: '/say "hi"',
            body: 'line1\nline2',
        });

        expect(script(custom, [other])).toBe(
            `response = rest_api_rpc.request(${quoteUrScriptString(other.id)}, "", ${quoteUrScriptString('POST')}, ${quoteUrScriptString('/say "hi"')}, ${quoteUrScriptString('line1\nline2')})`,
        );
        expect(validateRestProgramNode(custom, [other])).toEqual({ isValid: true });
    });

    it('emits nothing and is invalid without a server, command, path, or variable name', () => {
        const missingServer = programNode({ commandId: play.id });
        const missingCommand = programNode({ connectionId: ur.id, commandId: null });
        const disabled = programNode({ connectionId: ur.id, commandId: command(ur, 'powerOn').id });
        const unknownCommand = programNode({ connectionId: ur.id, commandId: 'gone' });
        const customWithoutPath = programNode({ connectionId: ur.id, commandId: CUSTOM_COMMAND_ID, path: '   ' });
        const unnamed = programNode({ connectionId: ur.id, commandId: play.id });
        unnamed.parameters.variable = declaration('');

        expect(validateRestProgramNode(missingServer, [ur])).toEqual({ isValid: false, errorMessageKey: 'Select a server' });
        expect(validateRestProgramNode(missingCommand, [ur])).toEqual({ isValid: false, errorMessageKey: 'Select a command' });
        expect(validateRestProgramNode(unknownCommand, [ur])).toEqual({ isValid: false, errorMessageKey: 'Select a command' });
        expect(validateRestProgramNode(disabled, [ur])).toEqual({ isValid: false, errorMessageKey: 'Command is turned off' });
        expect(validateRestProgramNode(customWithoutPath, [ur])).toEqual({ isValid: false, errorMessageKey: 'Enter a path' });
        expect(validateRestProgramNode(unnamed, [ur])).toEqual({ isValid: false, errorMessageKey: 'Enter a variable name' });

        for (const node of [missingServer, missingCommand, disabled, unknownCommand, customWithoutPath, unnamed]) {
            expect(script(node)).toBe('');
        }
    });

    it('declares the result variable as an empty global in the preamble', () => {
        const node = programNode({ connectionId: ur.id, commandId: play.id });
        const expected = new ScriptBuilder().globalVariable('response', '""').getScript();

        expect(generateRestProgramPreamble(node).getScript()).toBe(expected);
        expect(expected).toContain('global response');

        const referenced = programNode({ connectionId: ur.id, commandId: play.id });
        referenced.parameters.variable = { id: 'var-1', _IDENTIFIER: 'VariableReference' };
        const resolved: ResolvedProgramVariable = { name: 'status_text', valueType: 'string' };
        expect(generateRestProgramPreamble(referenced, resolved).getScript()).toBe(
            new ScriptBuilder().globalVariable('status_text', '""').getScript(),
        );
        expect(generateRestProgramPreamble(referenced).getScript()).toBe('');
        expect(generateRestProgramPreamble(referenced, { ...resolved, isDeleted: true }).getScript()).toBe('');
        expect(generateRestProgramPreamble(referenced, { ...resolved, isSuppressed: true }).getScript()).toBe('');

        const unnamed = programNode({ connectionId: ur.id, commandId: play.id });
        unnamed.parameters.variable = declaration('');
        expect(generateRestProgramPreamble(unnamed).getScript()).toBe('');
    });

    it('labels the node with the variable, then the server and command', () => {
        const saved = programNode({ connectionId: ur.id, commandId: play.id });
        const custom = programNode({ connectionId: mir.id, commandId: CUSTOM_COMMAND_ID, path: '/status' });

        expect(restProgramNodeLabel(saved, [ur, mir])).toEqual([
            {
                type: 'primary',
                translationKey: 'program-node-labels.REST-API-program-node.nodeTitle',
                interpolateParams: { variable: 'response' },
            },
            {
                type: 'secondary',
                translationKey: 'program-node-labels.REST-API-program-node.subTitle',
                interpolateParams: { server: 'Robot', command: 'Play' },
            },
        ]);
        expect(restProgramNodeLabel(custom, [ur, mir])[1].interpolateParams).toEqual({
            server: 'Cart',
            command: CUSTOM_COMMAND_LABEL,
        });
    });

    it('clears a command that does not belong to the new server and keeps Custom', () => {
        expect(commandIdAfterServerChange(play.id, mir)).toBeNull();
        expect(commandIdAfterServerChange(play.id, ur)).toBe(play.id);
        expect(commandIdAfterServerChange(CUSTOM_COMMAND_ID, mir)).toBe(CUSTOM_COMMAND_ID);
        expect(commandIdAfterServerChange(null, ur)).toBeNull();
    });

    it('keeps a saved variable and fills the fields an older node did not store', () => {
        const variable: VariableDeclaration = {
            id: 'var-9',
            name: 'status_text',
            valueType: 'string',
            _IDENTIFIER: 'VariableDeclaration',
        };
        const normalized = normalizeRestProgramNode(
            {
                type: 'old',
                version: '1.0.0',
                parameters: {
                    connectionId: 'ur-1',
                    commandId: CUSTOM_COMMAND_ID,
                    method: 'PUT',
                    path: '/hook',
                    body: '{}',
                    variable,
                },
            } as ProgramNode,
            declaration('response'),
        );

        expect(normalized).toEqual({
            type: REST_API_PROGRAM_NODE_TYPE,
            version: '1.0.1',
            lockChildren: false,
            allowsChildren: false,
            parameters: {
                connectionId: 'ur-1',
                commandId: CUSTOM_COMMAND_ID,
                method: 'PUT',
                path: '/hook',
                body: '{}',
                variable,
            },
        });

        const upgraded = normalizeRestProgramNode({ type: 'old', version: '1.0.0', parameters: {} } as ProgramNode, declaration('response'));
        expect(upgraded.parameters.commandId).toBeNull();
        expect(upgraded.parameters.method).toBe('GET');
        expect(isVariableDeclaration(upgraded.parameters.variable) && upgraded.parameters.variable.name).toBe('response');
    });

    function script(
        node: RestApiProgramNodeNode,
        connections: RestConnection[] = [ur, mir],
        resolvedMission?: ResolvedProgramVariable,
        resolvedFields?: Record<string, ResolvedProgramVariable | undefined>,
    ): string {
        return generateRestProgramScript(node, connections, undefined, resolvedMission, resolvedFields).getScript();
    }
});

function programNode(patch: Partial<RestApiProgramNodeParameters>): RestApiProgramNodeNode {
    return {
        type: REST_API_PROGRAM_NODE_TYPE,
        version: '1.0.1',
        allowsChildren: false,
        parameters: {
            connectionId: '',
            commandId: null,
            method: 'GET',
            path: '',
            body: '',
            variable: declaration('response'),
            ...patch,
        },
    };
}

function declaration(name: string): VariableDeclaration {
    return {
        id: 'var-1',
        name,
        valueType: 'string',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

function command(connection: RestConnection, presetKey: string): RestCommand {
    const found = connection.commands.find((item) => item.presetKey === presetKey);
    if (!found) {
        throw new Error(`missing ${presetKey}`);
    }
    return found;
}

function savedCall(connectionId: string, commandId: string, body: string): string {
    return `response = rest_api_rpc.request(${quoteUrScriptString(connectionId)}, ${quoteUrScriptString(commandId)}, "", "", ${quoteUrScriptString(body)})`;
}
