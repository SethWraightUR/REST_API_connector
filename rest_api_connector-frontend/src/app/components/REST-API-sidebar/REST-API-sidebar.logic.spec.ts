import { fingerprintConnections } from '../../models/fingerprint';
import { createConnection } from '../../models/connection-catalog';
import { RestCommand, RestConnection } from '../../models/rest-connection';
import { XmlRpcCaller } from '../../backend/xmlrpc-client';
import { CUSTOM_COMMAND_ID } from '../REST-API-program-node/REST-API-program-node.node';
import {
    formatSidebarResponse,
    isUnknownTargetError,
    readSentMessage,
    sendSidebarRequest,
    SIDEBAR_REQUEST_DETAIL,
    sidebarRequestArguments,
} from './REST-API-sidebar.logic';

describe('REST API sidebar request', () => {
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

    it('sends a saved command id and leaves method, path, and body empty', () => {
        const args = sidebarRequestArguments(ur, play.id, 'POST', '/typed', '{"x":1}');

        expect(args).toEqual([ur.id, play.id, '', '', '']);
        expect(args?.join(' ')).not.toContain('s3cret-token');
    });

    it('sends the typed body for load program and enqueue mission without saving it', () => {
        expect(sidebarRequestArguments(ur, loadProgram.id, 'GET', '', '{"name":"demo.urp"}')).toEqual([
            ur.id,
            loadProgram.id,
            '',
            '',
            '{"name":"demo.urp"}',
        ]);
        expect(sidebarRequestArguments(mir, enqueue.id, 'GET', '', '{"mission_id":"42"}')).toEqual([
            mir.id,
            enqueue.id,
            '',
            '',
            '{"mission_id":"42"}',
        ]);
        expect(sidebarRequestArguments(mir, enqueue.id, 'GET', '', '')).toBeUndefined();
        expect(sidebarRequestArguments(mir, enqueue.id, 'GET', '', '{"mission_id":""}')).toBeUndefined();
        expect(loadProgram.body).toBe('{"name":""}');
        expect(enqueue.body).toBe('{"mission_id":""}');

        const licensed = command(ur, 'isLicensed');
        licensed.enabled = true;
        expect(sidebarRequestArguments(ur, licensed.id, 'GET', '', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, licensed.id, 'GET', '', '', '/license/v1/license/com.example/widget')).toEqual([
            ur.id,
            licensed.id,
            '',
            '/license/v1/license/com.example/widget',
            '',
        ]);
        expect(licensed.path).toBe('/license/v1/license/{vendor_id}/{product_code}');
    });

    it('sends a custom method, path, and body with an empty command id', () => {
        const args = sidebarRequestArguments(ur, CUSTOM_COMMAND_ID, ' put ', ' /hook ', '{"a":1}');

        expect(args).toEqual([ur.id, '', 'PUT', '/hook', '{"a":1}']);
        expect(args?.join(' ')).not.toContain('s3cret-token');
    });

    it('stays unavailable until a saved command is selected or custom has a method and a path', () => {
        expect(sidebarRequestArguments(undefined, play.id, 'GET', '/hook', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, null, 'GET', '/hook', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, command(ur, 'powerOn').id, 'GET', '/hook', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, 'missing', 'GET', '/hook', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, CUSTOM_COMMAND_ID, 'GET', '   ', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, CUSTOM_COMMAND_ID, '   ', '/hook', '')).toBeUndefined();
        expect(sidebarRequestArguments(ur, play.id, '', '', '')).toEqual([ur.id, play.id, '', '', '']);
        expect(sidebarRequestArguments(ur, CUSTOM_COMMAND_ID, 'GET', '/hook', '')).toEqual([ur.id, '', 'GET', '/hook', '']);
    });

    it('recognizes only an unknown connection or command', () => {
        expect(isUnknownTargetError(result(0, '', 'Unknown connection'))).toBeTrue();
        expect(isUnknownTargetError(result(0, '', 'Unknown command'))).toBeTrue();
        expect(isUnknownTargetError(result(0, '', 'Command is disabled'))).toBeFalse();
        expect(isUnknownTargetError(result(0, '', 'Request timed out'))).toBeFalse();
        expect(isUnknownTargetError(result(200, 'Unknown connection', ''))).toBeFalse();
        expect(isUnknownTargetError('not json')).toBeFalse();
    });

    it('formats a proxy result and leaves other text unchanged', () => {
        expect(formatSidebarResponse(result(200, '{"mode":"POWER_ON"}', ''))).toBe('status: 200\n{"mode":"POWER_ON"}');
        expect(formatSidebarResponse(result(0, '', 'Unknown connection'))).toBe('status: 0\nUnknown connection');
        expect(formatSidebarResponse('raw')).toBe('raw');
    });

    it('keeps the sent message separate from the response text', () => {
        const sent = 'PUT http://10.0.0.8:80/universal-robots/robot-api/program/v1/state\nContent-Type: application/json\n\n{"action":"play"}';
        const raw = JSON.stringify({ status: 200, body: '{"mode":"PLAYING"}', error: '', sent });

        expect(readSentMessage(raw)).toBe(sent);
        expect(formatSidebarResponse(raw)).toBe('status: 200\n{"mode":"PLAYING"}');
        expect(formatSidebarResponse(raw)).not.toContain('10.0.0.8');
        expect(readSentMessage(result(0, '', 'Unknown connection'))).toBe('');
        expect(readSentMessage('raw')).toBe('');
    });

    it('checks the fingerprint once and retries once when the target is unknown', async () => {
        const caller = new ScriptedCaller([
            result(0, '', 'Unknown command'),
            '',
            result(200, 'ready', ''),
        ]);

        const response = await sendSidebarRequest(caller, [ur], [ur.id, play.id, '', '', '']);

        expect(response).toBe(result(200, 'ready', ''));
        expect(caller.methods).toEqual(['request', 'connections_fingerprint', 'register_connections', 'request']);
        expect(caller.requests).toEqual([
            [ur.id, play.id, '', '', '', SIDEBAR_REQUEST_DETAIL],
            [ur.id, play.id, '', '', '', SIDEBAR_REQUEST_DETAIL],
        ]);
        expect(caller.requests[0].join(' ')).not.toContain('s3cret-token');
        expect(caller.registered).toContain('s3cret-token');
        expect(caller.registered).toContain(play.id);
    });

    it('skips registration when the fingerprint already matches, then retries the request', async () => {
        const caller = new ScriptedCaller([
            result(0, '', 'Unknown connection'),
            fingerprintConnections([ur]),
            result(200, 'ready', ''),
        ]);

        await sendSidebarRequest(caller, [ur], [ur.id, play.id, '', '', '']);

        expect(caller.methods).toEqual(['request', 'connections_fingerprint', 'request']);
    });

    it('does not register or retry for any other result', async () => {
        const caller = new ScriptedCaller([result(0, '', 'Request timed out')]);

        const response = await sendSidebarRequest(caller, [ur], [ur.id, play.id, '', '', '']);

        expect(response).toContain('Request timed out');
        expect(caller.methods).toEqual(['request']);
    });

    it('does not retry a second time when the retried request is still unknown', async () => {
        const caller = new ScriptedCaller([
            result(0, '', 'Unknown connection'),
            '',
            result(0, '', 'Unknown connection'),
        ]);

        const response = await sendSidebarRequest(caller, [ur], [ur.id, play.id, '', '', '']);

        expect(response).toContain('Unknown connection');
        expect(caller.methods.filter((method) => method === 'request').length).toBe(2);
        expect(caller.methods.filter((method) => method === 'connections_fingerprint').length).toBe(1);
    });
});

function result(status: number, body: string, error: string): string {
    return JSON.stringify({ status, body, error });
}

function command(connection: RestConnection, presetKey: string): RestCommand {
    const found = connection.commands.find((item) => item.presetKey === presetKey);
    if (!found) {
        throw new Error(`missing ${presetKey}`);
    }
    return found;
}

class ScriptedCaller implements XmlRpcCaller {
    readonly methods: string[] = [];
    readonly requests: string[][] = [];
    registered = '';

    constructor(private readonly replies: string[]) {}

    async call(method: string, ...params: string[]): Promise<string> {
        this.methods.push(method);
        if (method === 'request') {
            this.requests.push(params);
        }
        if (method === 'register_connections') {
            this.registered = params[0] ?? '';
            return fingerprintConnections(JSON.parse(this.registered) as RestConnection[]);
        }
        const reply = this.replies.shift();
        if (reply === undefined) {
            throw new Error(`no reply for ${method}`);
        }
        return reply;
    }
}
