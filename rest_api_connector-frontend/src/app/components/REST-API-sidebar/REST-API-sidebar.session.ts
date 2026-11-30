import { LiteralOrVariable } from '../../models/connection-catalog';
import { HttpMethod } from '../../models/rest-connection';

/** One exchange in the sidebar log. The newest entry is first. */
export interface SidebarLogEntry {
    id: number;
    /** Local time the request was sent, to the second. */
    sentAt: string;
    sentText: string;
    responseText: string;
}

/** `YYYY-MM-DD HH:mm:ss` in local time. Fractions of a second are dropped. */
export function formatSidebarTimestamp(when: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
    const time = `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`;
    return `${date} ${time}`;
}

/**
 * Last sidebar form and the running log. Closing the sidebar destroys the component,
 * and this contribution stays loaded, so the next open can read them back from here.
 * Nothing in this session is written to the application node or to a program variable.
 */
export interface SidebarSession {
    connectionId: string;
    /** Null until a command is chosen. Empty when Custom is selected. */
    commandId: string | null;
    method: HttpMethod;
    path: string;
    body: string;
    /** Typed text or a variable name for each body part. */
    fieldInputs: Record<string, LiteralOrVariable>;
    /** Typed text or a variable name for each `{name}` in the path. */
    pathInputs: Record<string, LiteralOrVariable>;
    /** Newest exchange first. */
    log: SidebarLogEntry[];
}

function emptySession(): SidebarSession {
    return {
        connectionId: '',
        commandId: null,
        method: 'GET',
        path: '',
        body: '',
        fieldInputs: {},
        pathInputs: {},
        log: [],
    };
}

function copyLog(log: readonly SidebarLogEntry[]): SidebarLogEntry[] {
    return log.map((entry) => ({
        id: entry.id,
        sentAt: entry.sentAt,
        sentText: entry.sentText,
        responseText: entry.responseText,
    }));
}

let generation = 0;
let nextLogId = 1;
let session = emptySession();

/** A new log row. Ids stay unique for as long as this contribution is loaded. */
export function createSidebarLogEntry(sentText: string, responseText: string, sentAt: Date): SidebarLogEntry {
    const entry = { id: nextLogId, sentAt: formatSidebarTimestamp(sentAt), sentText, responseText };
    nextLogId += 1;
    return entry;
}

/**
 * Claim the session for this sidebar. A reply that finishes after close still saves,
 * until another sidebar has been opened and claimed the session.
 */
export function openSidebarSession(): { owner: number; session: SidebarSession } {
    generation += 1;
    return { owner: generation, session: { ...session, log: copyLog(session.log) } };
}

export function writeSidebarSession(owner: number, next: SidebarSession): void {
    if (owner !== generation) {
        return;
    }
    session = { ...next, log: copyLog(next.log) };
}

/** Test isolation. The running contribution never calls this. */
export function resetSidebarSession(): void {
    generation = 0;
    nextLogId = 1;
    session = emptySession();
}
