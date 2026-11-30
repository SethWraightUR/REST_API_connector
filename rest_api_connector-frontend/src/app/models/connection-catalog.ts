import { ConnectionKind, HttpMethod, RestCommand, RestConnection } from './rest-connection';
import { quoteUrScriptString } from './urscript-string';

interface CommandPreset {
  presetKey: string;
  name: string;
  method: HttpMethod;
  path: string;
  body: string;
}

/**
 * PolyScope X Robot API (`/universal-robots/robot-api/docs`, OpenAPI 5.0.119).
 * Paths are relative to `/universal-robots/robot-api`.
 * Robot state and program state are one preset per action. Every other operation is one preset.
 * `PUT /program/v1/load` is deprecated in that spec; load uses `PUT /program/v1/loaded` (`{"name":""}`).
 * Program file transfer and the support-file download are omitted.
 * `{vendor_id}` and `{product_code}` are entered when Is licensed is used.
 * Popup, log, system time, load program, and a user-written command take their body when the command is used.
 * Every preset starts disabled so the user turns on the commands that should appear in the dropdowns.
 */
const UR_COMMANDS: readonly CommandPreset[] = [
  { presetKey: 'powerOn', name: 'Power on', method: 'PUT', path: '/robotstate/v1/state', body: '{"action":"POWER_ON"}' },
  { presetKey: 'powerOff', name: 'Power off', method: 'PUT', path: '/robotstate/v1/state', body: '{"action":"POWER_OFF"}' },
  { presetKey: 'brakeRelease', name: 'Brake release', method: 'PUT', path: '/robotstate/v1/state', body: '{"action":"BRAKE_RELEASE"}' },
  { presetKey: 'unlockProtectiveStop', name: 'Unlock protective stop', method: 'PUT', path: '/robotstate/v1/state', body: '{"action":"UNLOCK_PROTECTIVE_STOP"}' },
  { presetKey: 'restartSafety', name: 'Restart safety', method: 'PUT', path: '/robotstate/v1/state', body: '{"action":"RESTART_SAFETY"}' },
  { presetKey: 'play', name: 'Play', method: 'PUT', path: '/program/v1/state', body: '{"action":"play"}' },
  { presetKey: 'pause', name: 'Pause', method: 'PUT', path: '/program/v1/state', body: '{"action":"pause"}' },
  { presetKey: 'resume', name: 'Resume', method: 'PUT', path: '/program/v1/state', body: '{"action":"resume"}' },
  { presetKey: 'stop', name: 'Stop', method: 'PUT', path: '/program/v1/state', body: '{"action":"stop"}' },
  { presetKey: 'programState', name: 'Read program state', method: 'GET', path: '/program/v1/state', body: '' },
  { presetKey: 'robotMode', name: 'Read robot mode', method: 'GET', path: '/robotstate/v1/robotmode', body: '' },
  { presetKey: 'safetyMode', name: 'Read safety mode', method: 'GET', path: '/robotstate/v1/safetymode', body: '' },
  { presetKey: 'remoteControl', name: 'Read remote-control state', method: 'GET', path: '/system/v1/controlmode', body: '' },
  { presetKey: 'loadProgram', name: 'Load program', method: 'PUT', path: '/program/v1/loaded', body: '{"name":""}' },
  { presetKey: 'isLicensed', name: 'Is licensed', method: 'GET', path: '/license/v1/license/{vendor_id}/{product_code}', body: '' },
  { presetKey: 'displayPopup', name: 'Display popup', method: 'POST', path: '/popup/v1/', body: '{"title":"","message":""}' },
  { presetKey: 'closePopup', name: 'Close popup', method: 'DELETE', path: '/popup/v1/', body: '' },
  { presetKey: 'clearSafetyPopup', name: 'Clear safety popup', method: 'DELETE', path: '/popup/v1/safety', body: '' },
  { presetKey: 'loadedProgram', name: 'Read loaded program', method: 'GET', path: '/program/v1/loaded', body: '' },
  { presetKey: 'programs', name: 'List programs', method: 'GET', path: '/programs/v1/', body: '' },
  { presetKey: 'generateFlightReport', name: 'Generate flight report', method: 'POST', path: '/supportfiles/v1/', body: '' },
  { presetKey: 'robotInformation', name: 'Read robot information', method: 'GET', path: '/system/v1/information', body: '' },
  { presetKey: 'addLog', name: 'Add log entry', method: 'POST', path: '/system/v1/log', body: '{"message":""}' },
  { presetKey: 'operationalMode', name: 'Read operational mode', method: 'GET', path: '/system/v1/operationalmode', body: '' },
  { presetKey: 'shutdown', name: 'Shutdown', method: 'PUT', path: '/system/v1/shutdown', body: '' },
  { presetKey: 'systemTime', name: 'Read system time', method: 'GET', path: '/system/v1/system-time', body: '' },
  { presetKey: 'setSystemTime', name: 'Set system time', method: 'PUT', path: '/system/v1/system-time', body: '{"time":""}' },
  { presetKey: 'versions', name: 'Read versions', method: 'GET', path: '/versions/v1/', body: '' },
];

/** MiR REST API 2.0.0. Paths are relative to `/api/v2.0.0`. Presets start disabled. */
const MIR_COMMANDS: readonly CommandPreset[] = [
  { presetKey: 'status', name: 'Get status', method: 'GET', path: '/status', body: '' },
  { presetKey: 'pause', name: 'Pause', method: 'PUT', path: '/status', body: '{"state_id":4}' },
  { presetKey: 'ready', name: 'Set ready', method: 'PUT', path: '/status', body: '{"state_id":3}' },
  { presetKey: 'missions', name: 'Get missions', method: 'GET', path: '/missions', body: '' },
  { presetKey: 'missionQueue', name: 'Get mission queue', method: 'GET', path: '/mission_queue', body: '' },
  { presetKey: 'clearMissionQueue', name: 'Clear mission queue', method: 'DELETE', path: '/mission_queue', body: '' },
  { presetKey: 'enqueueMission', name: 'Enqueue mission', method: 'POST', path: '/mission_queue', body: '{"mission_id":""}' },
  { presetKey: 'positions', name: 'Get positions', method: 'GET', path: '/positions', body: '' },
  { presetKey: 'maps', name: 'Get maps', method: 'GET', path: '/maps', body: '' },
];

/** Preset commands whose body is entered when the command is used. A user-written command's body is set in the application node. */
const EDITABLE_BODY_PRESET_KEYS = new Set(['loadProgram', 'displayPopup', 'addLog', 'setSystemTime']);

const DEFAULT_NAMES: Record<ConnectionKind, string> = {
  ur: 'UR',
  mir: 'MiR',
  other: 'Other',
};

/**
 * Names are shown beside Delete in a column that is at most 20rem wide.
 * Sixteen wide characters of the 13px button font fit there on one line,
 * so a longer name would have to shrink or scroll the list.
 */
export const SERVER_NAME_MAX_LENGTH = 16;

/** Trim a server name and cut it to {@link SERVER_NAME_MAX_LENGTH}. */
export function limitServerName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= SERVER_NAME_MAX_LENGTH) {
    return trimmed;
  }
  return trimmed.slice(0, SERVER_NAME_MAX_LENGTH).trim();
}

/** The name a new server gets before a numeric suffix is added to keep it unique. */
export function defaultConnectionName(kind: ConnectionKind): string {
  return DEFAULT_NAMES[kind];
}

/**
 * A name that is not already in `taken`.
 * Uses `base` when it is free, otherwise `base 2`, `base 3`, and so on.
 */
export function uniqueConnectionName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((name) => name.trim()).filter((name) => name.length > 0));
  const stem = limitServerName(base);
  if (stem && !used.has(stem)) {
    return stem;
  }
  const prefix = stem || defaultConnectionName('other');
  let suffix = 2;
  let candidate = '';
  do {
    const extra = ` ${suffix}`;
    const head = prefix.slice(0, Math.max(SERVER_NAME_MAX_LENGTH - extra.length, 0)).trim();
    candidate = `${head}${extra}`;
    suffix += 1;
  } while (used.has(candidate));
  return candidate;
}

/**
 * Copy `connections`, giving any blank, repeated, or over-long name the next free one.
 * Servers that already have a unique name keep the same object.
 */
export function assignUniqueConnectionNames<T extends { name?: string; kind?: ConnectionKind }>(connections: readonly T[]): T[] {
  const taken: string[] = [];
  let changed = false;
  const next = connections.map((connection) => {
    if (typeof connection.name !== 'string') {
      return connection;
    }
    const base = connection.name.trim() ? connection.name : defaultConnectionName(connection.kind ?? 'other');
    const name = uniqueConnectionName(base, taken);
    taken.push(name);
    if (name === connection.name) {
      return connection;
    }
    changed = true;
    return { ...connection, name };
  });
  return changed ? next : (connections as T[]);
}

/** Name a new custom command gets before a numeric suffix keeps it unique. */
export const DEFAULT_COMMAND_NAME = 'New command';

/** `base` when no custom command uses it, otherwise `base 2`, `base 3`, and so on. */
export function uniqueCommandName(base: string, commands: readonly Pick<RestCommand, 'name' | 'presetKey'>[]): string {
  const used = new Set(commands.filter((command) => command.presetKey === '').map((command) => command.name.trim()));
  let candidate = base;
  for (let suffix = 2; used.has(candidate); suffix += 1) {
    candidate = `${base} ${suffix}`;
  }
  return candidate;
}

/**
 * Copy `connections`, giving any blank or repeated custom command name on a server the next free one.
 * The first command with a name keeps it. Preset commands, and servers whose names are already unique,
 * keep the same objects.
 */
export function assignUniqueCommandNames<T extends { commands?: RestCommand[] }>(connections: readonly T[]): T[] {
  let changed = false;
  const next = connections.map((connection) => {
    if (!Array.isArray(connection.commands)) {
      return connection;
    }
    // Names that stay are reserved first, so a renamed command never takes a name another one already has.
    const taken = new Set<string>();
    const keeps = connection.commands.map((command) => {
      if (command.presetKey !== '' || typeof command.name !== 'string') {
        return true;
      }
      const trimmed = command.name.trim();
      if (!trimmed || taken.has(trimmed)) {
        return false;
      }
      taken.add(trimmed);
      return true;
    });
    let renamed = false;
    const commands = connection.commands.map((command, index) => {
      if (keeps[index]) {
        return command;
      }
      const base = command.name.trim() || DEFAULT_COMMAND_NAME;
      let name = base;
      for (let suffix = 2; taken.has(name); suffix += 1) {
        name = `${base} ${suffix}`;
      }
      taken.add(name);
      renamed = true;
      return { ...command, name };
    });
    if (!renamed) {
      return connection;
    }
    changed = true;
    return { ...connection, commands };
  });
  return changed ? next : (connections as T[]);
}

export interface CreateConnectionOptions {
  id?: string;
  name?: string;
  host?: string;
}

export interface CreateUserCommandInput {
  id?: string;
  name: string;
  method: HttpMethod;
  path: string;
  body?: string;
}

/** True when this command's body is entered on the program node and in the sidebar. */
export function commandBodyIsEditable(command: Pick<RestCommand, 'presetKey'>): boolean {
  return EDITABLE_BODY_PRESET_KEYS.has(command.presetKey);
}

/** The application variable that supplies a user-written command's body, or an empty string. */
export function commandBodyVariableName(command: Pick<RestCommand, 'presetKey' | 'bodyVariable'>): string {
  return command.presetKey === '' && typeof command.bodyVariable === 'string' ? command.bodyVariable.trim() : '';
}

/** One part of a command body. `whole` is the entire body, not one JSON property. */
export interface CommandBodyField {
  key: string;
  whole: boolean;
}

/** Typed text, or the name of a string variable. */
export interface LiteralOrVariable {
  selectedType: 'VALUE' | 'VARIABLE';
  value: string;
}

/**
 * Parts the user fills in for this command.
 * A JSON object of strings is one part per key. A user-written command has none: its body is set in the application node.
 */
export function commandBodyFields(command: Pick<RestCommand, 'presetKey' | 'body'>): CommandBodyField[] {
  if (!commandBodyIsEditable(command)) {
    return [];
  }
  const parsed = jsonObject(command.body);
  if (parsed) {
    const keys = Object.keys(parsed).filter((key) => typeof parsed[key] === 'string');
    if (keys.length > 0 && keys.length === Object.keys(parsed).length) {
      return keys.map((key) => ({ key, whole: false }));
    }
  }
  return [];
}

/** Text each part starts with. A whole body uses the saved text. JSON parts use their string values. */
export function commandBodyFieldDefaults(command: Pick<RestCommand, 'presetKey' | 'body'>): Record<string, string> {
  const fields = commandBodyFields(command);
  if (fields.length === 1 && fields[0].whole) {
    return { [fields[0].key]: command.body };
  }
  const parsed = jsonObject(command.body) ?? {};
  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = parsed[field.key];
    values[field.key] = typeof value === 'string' ? value : '';
  }
  return values;
}

/** Request body built from typed text for each part. */
export function commandBodyFromValues(command: Pick<RestCommand, 'presetKey' | 'body'>, values: Record<string, string>): string {
  const fields = commandBodyFields(command);
  if (fields.length === 1 && fields[0].whole) {
    return values[fields[0].key] ?? '';
  }
  const next: Record<string, string> = {};
  for (const field of fields) {
    next[field.key] = values[field.key] ?? '';
  }
  return JSON.stringify(next);
}

/**
 * URScript expression for the body.
 * Typed text is one quoted JSON string. A variable is joined in between the surrounding JSON.
 * A whole body that is a variable is that variable alone.
 */
export function commandBodyScript(
  command: Pick<RestCommand, 'presetKey' | 'body'>,
  inputs: Record<string, LiteralOrVariable>,
  variableNames: Record<string, string>,
): string {
  const fields = commandBodyFields(command);
  if (fields.length === 1 && fields[0].whole) {
    const input = inputs[fields[0].key] ?? { selectedType: 'VALUE', value: '' };
    if (input.selectedType === 'VARIABLE') {
      return variableNames[fields[0].key] ?? '';
    }
    return quoteUrScriptString(input.value);
  }
  const pieces: Array<{ kind: 'text'; text: string } | { kind: 'var'; name: string }> = [];
  const text = (value: string) => {
    const last = pieces[pieces.length - 1];
    if (last?.kind === 'text') {
      last.text += value;
    } else {
      pieces.push({ kind: 'text', text: value });
    }
  };
  text('{');
  fields.forEach((field, index) => {
    if (index > 0) {
      text(',');
    }
    text(`${JSON.stringify(field.key)}:`);
    const input = inputs[field.key] ?? { selectedType: 'VALUE', value: '' };
    if (input.selectedType === 'VARIABLE') {
      text('"');
      pieces.push({ kind: 'var', name: variableNames[field.key] ?? '' });
      text('"');
    } else {
      text(JSON.stringify(input.value));
    }
  });
  text('}');
  if (pieces.every((piece) => piece.kind === 'text')) {
    return quoteUrScriptString(pieces.map((piece) => (piece.kind === 'text' ? piece.text : '')).join(''));
  }
  return pieces.map((piece) => (piece.kind === 'text' ? quoteUrScriptString(piece.text) : piece.name)).join('+');
}

function jsonObject(body: string): Record<string, unknown> | undefined {
  if (!body) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** One `{name}` in a command path. */
export interface CommandPathField {
  key: string;
}

function pathPlaceholder(): RegExp {
  return /\{([A-Za-z0-9_]+)\}/g;
}

/** Each `{name}` in order. `exec` keeps this on the worker's older TypeScript lib. */
function eachPathPlaceholder(path: string, visit: (match: RegExpExecArray) => void): void {
  const pattern = pathPlaceholder();
  let match: RegExpExecArray | null = pattern.exec(path);
  while (match) {
    visit(match);
    match = pattern.exec(path);
  }
}

/** Placeholders in the catalog path, in the order they appear. */
export function commandPathFields(command: Pick<RestCommand, 'path'>): CommandPathField[] {
  const fields: CommandPathField[] = [];
  const seen = new Set<string>();
  eachPathPlaceholder(command.path, (match) => {
    const key = match[1];
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    fields.push({ key });
  });
  return fields;
}

/** Catalog path with each `{name}` replaced by typed text. */
export function commandPathFromValues(command: Pick<RestCommand, 'path'>, values: Record<string, string>): string {
  return command.path.replace(pathPlaceholder(), (_match, key: string) => values[key] ?? '');
}

/**
 * URScript expression for the path.
 * Typed text is one quoted path. A variable is joined in between the surrounding text.
 */
export function commandPathScript(
  command: Pick<RestCommand, 'path'>,
  inputs: Record<string, LiteralOrVariable>,
  variableNames: Record<string, string>,
): string {
  const pieces: Array<{ kind: 'text'; text: string } | { kind: 'var'; name: string }> = [];
  const text = (value: string) => {
    if (!value) {
      return;
    }
    const last = pieces[pieces.length - 1];
    if (last?.kind === 'text') {
      last.text += value;
    } else {
      pieces.push({ kind: 'text', text: value });
    }
  };
  let lastIndex = 0;
  eachPathPlaceholder(command.path, (match) => {
    text(command.path.slice(lastIndex, match.index));
    const key = match[1];
    const input = inputs[key] ?? { selectedType: 'VALUE', value: '' };
    if (input.selectedType === 'VARIABLE') {
      pieces.push({ kind: 'var', name: variableNames[key] ?? '' });
    } else {
      text(input.value.trim());
    }
    lastIndex = match.index + match[0].length;
  });
  text(command.path.slice(lastIndex));
  if (pieces.length === 0) {
    return quoteUrScriptString('');
  }
  if (pieces.every((piece) => piece.kind === 'text')) {
    return quoteUrScriptString(pieces.map((piece) => (piece.kind === 'text' ? piece.text : '')).join(''));
  }
  return pieces.map((piece) => (piece.kind === 'text' ? quoteUrScriptString(piece.text) : piece.name)).join('+');
}

/**
 * Add catalog presets that a saved UR or MiR server does not have yet, and drop presets that left the catalog.
 * Commands that stay keep their id, enabled flag, and body. User-written commands stay.
 * Returns the same array when the list already matches.
 */
export function appendMissingPresetCommands<T extends { kind?: ConnectionKind; commands?: RestCommand[] }>(connections: readonly T[]): T[] {
  let changed = false;
  const next = connections.map((connection) => {
    const catalog = catalogFor(connection.kind);
    if (!catalog || !Array.isArray(connection.commands)) {
      return connection;
    }
    const allowed = new Set(catalog.map((preset) => preset.presetKey));
    const kept = connection.commands.filter((command) => command.presetKey === '' || allowed.has(command.presetKey));
    const present = new Set(kept.map((command) => command.presetKey).filter((key) => key !== ''));
    const missing = catalog.filter((preset) => !present.has(preset.presetKey));
    if (missing.length === 0 && kept.length === connection.commands.length) {
      return connection;
    }
    changed = true;
    return {
      ...connection,
      commands: [...kept, ...missing.map(toDisabledCommand)],
    };
  });
  return changed ? next : (connections as T[]);
}

function catalogFor(kind: ConnectionKind | undefined): readonly CommandPreset[] | undefined {
  if (kind === 'ur') {
    return UR_COMMANDS;
  }
  if (kind === 'mir') {
    return MIR_COMMANDS;
  }
  return undefined;
}

/** Enqueue mission asks for a mission when it is selected. The server does not store one. */
export function commandAsksForMission(command: Pick<RestCommand, 'presetKey'>): boolean {
  return command.presetKey === 'enqueueMission';
}

/** JSON body for `POST /mission_queue`. */
export function enqueueMissionBody(missionId: string): string {
  return JSON.stringify({ mission_id: missionId });
}

/** Mission id stored in an enqueue body. Empty when the body is not that JSON. */
export function missionIdFromBody(body: string): string {
  if (!body) {
    return '';
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return '';
    }
    const missionId = (parsed as { mission_id?: unknown }).mission_id;
    return typeof missionId === 'string' ? missionId : '';
  } catch {
    return '';
  }
}

/**
 * Body sent for one use of a saved command.
 * Enqueue mission sends `{"mission_id":"..."}` when a mission was entered.
 * Load program sends the body typed for that use.
 * A user-written command sends the body of its application variable, passed in as `body`.
 * Otherwise it sends nothing, and the saved body is used.
 * A body built from separate fields is already that text.
 */
export function savedCommandRequestBody(command: Pick<RestCommand, 'presetKey' | 'bodyVariable'>, body: string): string {
  if (commandBodyVariableName(command)) {
    return body;
  }
  if (commandAsksForMission(command)) {
    const missionId = missionIdFromBody(body).trim();
    return missionId ? enqueueMissionBody(missionId) : '';
  }
  return commandBodyIsEditable(command) ? body : '';
}

/** A command the user wrote. It has no preset key and starts enabled. */
export function createUserCommand(input: CreateUserCommandInput): RestCommand {
  return {
    id: input.id ?? newId(),
    name: input.name,
    method: input.method,
    path: input.path,
    body: input.body ?? '',
    enabled: true,
    presetKey: '',
  };
}

/**
 * Copy the catalog for `kind` onto a new connection.
 * UR and MiR commands start disabled. Other starts with an empty command list.
 */
export function createConnection(kind: ConnectionKind, options: CreateConnectionOptions = {}): RestConnection {
  const id = options.id ?? newId();
  const name = options.name ?? DEFAULT_NAMES[kind];
  const host = options.host ?? '';

  if (kind === 'ur') {
    return {
      id,
      name,
      kind,
      scheme: 'http',
      host,
      port: 80,
      basePath: '/universal-robots/robot-api',
      auth: { type: 'bearer', token: '' },
      commands: UR_COMMANDS.map(toDisabledCommand),
    };
  }

  if (kind === 'mir') {
    return {
      id,
      name,
      kind,
      scheme: 'http',
      host,
      port: 80,
      basePath: '/api/v2.0.0',
      auth: { type: 'basic', username: '', password: '' },
      commands: MIR_COMMANDS.map(toDisabledCommand),
    };
  }

  return {
    id,
    name,
    kind: 'other',
    scheme: 'http',
    host,
    port: 80,
    basePath: '',
    auth: { type: 'none' },
    commands: [],
  };
}

function toDisabledCommand(preset: CommandPreset): RestCommand {
  return {
    id: newId(),
    name: preset.name,
    method: preset.method,
    path: preset.path,
    body: preset.body,
    enabled: false,
    presetKey: preset.presetKey,
  };
}

function newId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
