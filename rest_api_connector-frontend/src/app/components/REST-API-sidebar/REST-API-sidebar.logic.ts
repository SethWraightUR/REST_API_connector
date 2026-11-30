import { registerConnectionsIfChanged } from '../../backend/register-connections';
import { XmlRpcCaller } from '../../backend/xmlrpc-client';
import { commandAsksForMission, commandPathFields, savedCommandRequestBody } from '../../models/connection-catalog';
import { RestConnection } from '../../models/rest-connection';
import { CUSTOM_COMMAND_ID } from '../REST-API-program-node/REST-API-program-node.node';

/** Dropdown value for Custom. The request itself uses an empty command id. */
export const SIDEBAR_CUSTOM_OPTION = '__custom__';

/**
 * Sixth `request` argument. The backend then returns the HTTP message it sent
 * and does not shorten the response to a URScript string. Program nodes omit it.
 */
export const SIDEBAR_REQUEST_DETAIL = '1';

const UNKNOWN_CONNECTION = 'Unknown connection';
const UNKNOWN_COMMAND = 'Unknown command';

/**
 * Arguments for XML-RPC `request`: connection id, command id, method, path, body.
 * A saved command sends its id and leaves method and path empty.
 * Load program and a user-written command also send the typed body.
 * Enqueue mission sends `{"mission_id":"..."}` and is not ready until a mission is entered.
 * Custom sends the typed method, path, and body with an empty command id.
 * Credentials are not part of these arguments.
 */
export function sidebarRequestArguments(
    connection: RestConnection | undefined,
    commandId: string | null,
    method: string,
    path: string,
    body: string,
    savedPath = '',
): [string, string, string, string, string] | undefined {
    if (!connection || commandId === null) {
        return undefined;
    }
    if (commandId === CUSTOM_COMMAND_ID) {
        const customMethod = method.trim().toUpperCase();
        const customPath = path.trim();
        if (!customMethod || !customPath) {
            return undefined;
        }
        return [connection.id, CUSTOM_COMMAND_ID, customMethod, customPath, body];
    }
    const command = connection.commands.find((item) => item.id === commandId);
    if (!command?.enabled) {
        return undefined;
    }
    const outgoingBody = savedCommandRequestBody(command, body);
    if (commandAsksForMission(command) && !outgoingBody) {
        return undefined;
    }
    if (commandPathFields(command).length > 0) {
        const filled = savedPath.trim();
        if (!filled || filled.includes('{')) {
            return undefined;
        }
        return [connection.id, command.id, '', filled, outgoingBody];
    }
    return [connection.id, command.id, '', '', outgoingBody];
}

/** True when the backend refused the call because it has no matching saved target. */
export function isUnknownTargetError(result: string): boolean {
    const error = readError(result);
    return error === UNKNOWN_CONNECTION || error === UNKNOWN_COMMAND;
}

/**
 * The HTTP message the backend sent, exactly as it reported it.
 * Empty when the call never left this service, or when the result has no `sent` field.
 */
export function readSentMessage(result: string): string {
    return parseResult(result)?.sent ?? '';
}

/**
 * Show status, then the error and body when the backend returned them.
 * The sent message is not copied here. Anything that is not the proxy's result
 * object is shown unchanged.
 */
export function formatSidebarResponse(result: string): string {
    const parsed = parseResult(result);
    if (!parsed) {
        return result;
    }
    const lines = [`status: ${parsed.status}`];
    if (parsed.error) {
        lines.push(parsed.error);
    }
    if (parsed.body) {
        lines.push(parsed.body);
    }
    return lines.join('\n');
}

/**
 * Call `request`. When the backend reports an unknown connection or command,
 * compare fingerprints once, register the saved list only when they differ,
 * and try that same request one more time.
 * A second unknown result is returned as-is. Other errors are not retried.
 * Each call asks for the HTTP message that was sent. Registration is the only
 * place the connection list, including credentials, is sent.
 */
export async function sendSidebarRequest(
    caller: XmlRpcCaller,
    connections: readonly RestConnection[],
    args: readonly [string, string, string, string, string],
): Promise<string> {
    const first = await caller.call('request', args[0], args[1], args[2], args[3], args[4], SIDEBAR_REQUEST_DETAIL);
    if (!isUnknownTargetError(first)) {
        return first;
    }
    await registerConnectionsIfChanged(caller, connections);
    return caller.call('request', args[0], args[1], args[2], args[3], args[4], SIDEBAR_REQUEST_DETAIL);
}

interface RequestResult {
    status: number | string;
    body: string;
    error: string;
    sent: string;
}

function parseResult(result: string): RequestResult | undefined {
    try {
        const parsed = JSON.parse(result) as { status?: unknown; body?: unknown; error?: unknown; sent?: unknown };
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return undefined;
        }
        if (!('status' in parsed) && !('body' in parsed) && !('error' in parsed)) {
            return undefined;
        }
        const status = typeof parsed.status === 'number' || typeof parsed.status === 'string' ? parsed.status : 0;
        return {
            status,
            body: typeof parsed.body === 'string' ? parsed.body : '',
            error: typeof parsed.error === 'string' ? parsed.error : '',
            sent: typeof parsed.sent === 'string' ? parsed.sent : '',
        };
    } catch {
        return undefined;
    }
}

function readError(result: string): string {
    return parseResult(result)?.error ?? '';
}
