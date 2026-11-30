import {
  appendMissingPresetCommands,
  assignUniqueCommandNames,
  assignUniqueConnectionNames,
  commandAsksForMission,
  commandBodyFields,
  commandBodyFromValues,
  commandBodyIsEditable,
  commandBodyScript,
  commandPathFields,
  commandPathFromValues,
  commandPathScript,
  createConnection,
  createUserCommand,
  SERVER_NAME_MAX_LENGTH,
  uniqueConnectionName,
} from './connection-catalog';
import { canonicalJson, fingerprintConnections, sha256Hex } from './fingerprint';
import { RestCommand, RestConnection } from './rest-connection';
import { escapeUrScriptString, quoteUrScriptString } from './urscript-string';

describe('connection catalogs', () => {
  const urCommands: Array<Pick<RestCommand, 'presetKey' | 'name' | 'method' | 'path' | 'body'>> = [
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

  const mirCommands: Array<Pick<RestCommand, 'presetKey' | 'name' | 'method' | 'path' | 'body'>> = [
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

  it('copies the UR catalog with every command disabled', () => {
    const connection = createConnection('ur', { id: 'ur-1', host: '10.0.0.8' });

    expect(connection).toEqual(jasmine.objectContaining({
      id: 'ur-1',
      name: 'UR',
      kind: 'ur',
      scheme: 'http',
      host: '10.0.0.8',
      port: 80,
      basePath: '/universal-robots/robot-api',
      auth: { type: 'bearer', token: '' },
    }));
    expect(connection.commands.length).toBe(urCommands.length);
    expect(connection.commands.every((command) => command.enabled === false)).toBeTrue();
    expect(new Set(connection.commands.map((command) => command.id)).size).toBe(connection.commands.length);
    expect(summarize(connection.commands)).toEqual(urCommands);
    expect(commandBodyIsEditable(connection.commands.find((command) => command.presetKey === 'loadProgram') as RestCommand)).toBeTrue();
    expect(commandBodyIsEditable(connection.commands.find((command) => command.presetKey === 'displayPopup') as RestCommand)).toBeTrue();
    expect(commandBodyIsEditable(connection.commands.find((command) => command.presetKey === 'addLog') as RestCommand)).toBeTrue();
    expect(commandBodyIsEditable(connection.commands.find((command) => command.presetKey === 'setSystemTime') as RestCommand)).toBeTrue();
    expect(commandBodyIsEditable(connection.commands.find((command) => command.presetKey === 'play') as RestCommand)).toBeFalse();
    const licensed = connection.commands.find((command) => command.presetKey === 'isLicensed') as RestCommand;
    expect(commandPathFields(licensed).map((field) => field.key)).toEqual(['vendor_id', 'product_code']);
    expect(commandPathFields(connection.commands.find((command) => command.presetKey === 'play') as RestCommand)).toEqual([]);
    expect(commandPathFromValues(licensed, { vendor_id: 'com.example', product_code: 'widget' })).toBe('/license/v1/license/com.example/widget');
    expect(commandPathScript(licensed, {
      vendor_id: { selectedType: 'VARIABLE', value: 'vendor' },
      product_code: { selectedType: 'VALUE', value: 'widget' },
    }, { vendor_id: 'vendor' })).toBe(`${quoteUrScriptString('/license/v1/license/')}+vendor+${quoteUrScriptString('/widget')}`);
    const popup = connection.commands.find((command) => command.presetKey === 'displayPopup') as RestCommand;
    expect(commandBodyFields(popup).map((field) => field.key)).toEqual(['title', 'message']);
    expect(commandBodyFromValues(popup, { title: 'Hello', message: 'Ready' })).toBe('{"title":"Hello","message":"Ready"}');
    expect(commandBodyScript(popup, {
      title: { selectedType: 'VALUE', value: 'Hello' },
      message: { selectedType: 'VARIABLE', value: 'note' },
    }, { message: 'note' })).toBe(`${quoteUrScriptString('{"title":"Hello","message":"')}+note+${quoteUrScriptString('"}')}`);
    expect(commandBodyFields(connection.commands.find((command) => command.presetKey === 'play') as RestCommand)).toEqual([]);
  });

  it('copies the MiR catalog with every command disabled', () => {
    const connection = createConnection('mir', { id: 'mir-1' });

    expect(connection).toEqual(jasmine.objectContaining({
      id: 'mir-1',
      kind: 'mir',
      scheme: 'http',
      host: '',
      port: 80,
      basePath: '/api/v2.0.0',
      auth: { type: 'basic', username: '', password: '' },
    }));
    expect(connection.commands.every((command) => command.enabled === false)).toBeTrue();
    expect(summarize(connection.commands)).toEqual(mirCommands);
    const enqueue = connection.commands.find((command) => command.presetKey === 'enqueueMission') as RestCommand;
    expect(commandBodyIsEditable(enqueue)).toBeFalse();
    expect(commandAsksForMission(enqueue)).toBeTrue();
  });

  it('starts an Other connection with no commands', () => {
    const connection = createConnection('other', { id: 'other-1', name: 'Warehouse' });

    expect(connection).toEqual({
      id: 'other-1',
      name: 'Warehouse',
      kind: 'other',
      scheme: 'http',
      host: '',
      port: 80,
      basePath: '',
      auth: { type: 'none' },
      commands: [],
    });
  });

  it('gives a user-written command no preset key and leaves it enabled', () => {
    const command = createUserCommand({
      id: 'cmd-1',
      name: 'Ping',
      method: 'GET',
      path: '/ping',
    });

    expect(command).toEqual({
      id: 'cmd-1',
      name: 'Ping',
      method: 'GET',
      path: '/ping',
      body: '',
      enabled: true,
      presetKey: '',
    });
    // A user-written command's body is set in the application node, not when the command is used.
    expect(commandBodyIsEditable(command)).toBeFalse();
    expect(commandBodyFields({ ...command, body: '{"a":"b"}' })).toEqual([]);
  });

  it('renames only repeated or blank custom commands and keeps unique lists as they are', () => {
    const ur = createConnection('ur', { id: 'ur-1' });
    const unique = [ur];
    expect(assignUniqueCommandNames(unique)).toBe(unique);

    const hook = createUserCommand({ name: 'Hook', method: 'GET', path: '/a' });
    const again = createUserCommand({ name: 'Hook', method: 'GET', path: '/b' });
    const blank = createUserCommand({ name: '', method: 'GET', path: '/c' });
    const other = { ...ur, id: 'ur-2', commands: [hook, again, blank] };
    const [fixed] = assignUniqueCommandNames([other]);

    expect(fixed.commands.map((command) => command.name)).toEqual(['Hook', 'Hook 2', 'New command']);
    expect(fixed.commands[0]).toBe(hook);
    expect(fixed.commands[1].id).toBe(again.id);
    expect(again.name).toBe('Hook');
  });

  it('numbers a repeated name and leaves a free name unchanged', () => {
    expect(uniqueConnectionName('UR', [])).toBe('UR');
    expect(uniqueConnectionName(' UR ', ['UR'])).toBe('UR 2');
    expect(uniqueConnectionName('UR', ['UR', 'UR 2', 'MiR'])).toBe('UR 3');
    expect(uniqueConnectionName('UR', ['UR 2'])).toBe('UR');

    const servers = assignUniqueConnectionNames([
      { id: 'a', name: 'UR', kind: 'ur' as const },
      { id: 'b', name: 'UR', kind: 'ur' as const },
      { id: 'c', name: '  UR  ', kind: 'ur' as const },
      { id: 'd', name: 'MiR', kind: 'mir' as const },
      { id: 'e' },
    ]);

    expect(servers.map((server) => server.name)).toEqual(['UR', 'UR 2', 'UR 3', 'MiR', undefined]);

    const long = 'A much longer server name';
    const shortened = long.slice(0, SERVER_NAME_MAX_LENGTH);
    expect(uniqueConnectionName(long, [])).toBe(shortened);
    expect(uniqueConnectionName(long, [shortened]).length).toBeLessThanOrEqual(SERVER_NAME_MAX_LENGTH);
    expect(uniqueConnectionName(long, [shortened])).not.toBe(shortened);
    expect(servers[0]).toEqual({ id: 'a', name: 'UR', kind: 'ur' });
    expect(servers[4]).toEqual({ id: 'e' });
  });

  it('adds missing UR presets and leaves commands that are already stored', () => {
    const stored = createConnection('ur', { id: 'ur-1' });
    stored.commands = stored.commands.filter((command) => command.presetKey === 'powerOn' || command.presetKey === 'play');
    stored.commands.push({
      id: 'file',
      name: 'Download program',
      method: 'GET',
      path: '/programs/v1/{name}',
      body: '',
      enabled: true,
      presetKey: 'downloadProgram',
    });
    stored.commands[0].enabled = true;
    const powerOnId = stored.commands[0].id;

    const [synced] = appendMissingPresetCommands([stored]);

    expect(synced).not.toBe(stored);
    expect(synced.commands[0].id).toBe(powerOnId);
    expect(synced.commands[0].enabled).toBeTrue();
    expect(synced.commands.some((command) => command.presetKey === 'downloadProgram')).toBeFalse();
    expect(summarize(synced.commands.filter((command) => command.presetKey === 'powerOn' || command.presetKey === 'play'))).toEqual([
      urCommands[0],
      urCommands.find((command) => command.presetKey === 'play'),
    ]);
    expect(summarize(synced.commands)).toEqual([
      urCommands[0],
      urCommands.find((command) => command.presetKey === 'play'),
      ...urCommands.filter((command) => command.presetKey !== 'powerOn' && command.presetKey !== 'play'),
    ]);
    const already = [synced];
    expect(appendMissingPresetCommands(already)).toBe(already);
    const plain: Array<{ kind?: 'other'; commands?: RestCommand[] }> = [{ }];
    expect(appendMissingPresetCommands(plain)).toBe(plain);
  });

  it('copies catalog commands so a later edit does not change the next connection', () => {
    const first = createConnection('ur', { id: 'ur-1' });
    first.commands[0].enabled = true;
    first.commands[0].body = 'changed';
    const second = createConnection('ur', { id: 'ur-2' });

    expect(second.commands[0].enabled).toBeFalse();
    expect(second.commands[0].body).toBe('{"action":"POWER_ON"}');
  });
});

describe('connection fingerprint', () => {
  const saved: RestConnection = {
    id: 'conn-1',
    name: 'UR',
    kind: 'ur',
    scheme: 'http',
    host: '10.0.0.8',
    port: 80,
    basePath: '/universal-robots/robot-api',
    auth: { type: 'bearer', token: 'tökën' },
    commands: [
      {
        id: 'cmd-1',
        name: 'Load program',
        method: 'PUT',
        path: '/program/v1/loaded',
        body: '{"name":""}',
        enabled: false,
        presetKey: 'loadProgram',
      },
    ],
  };

  it('matches SHA-256 of the canonical JSON, including credentials and unicode', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(canonicalJson([])).toBe('[]');
    expect(fingerprintConnections([])).toBe('4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945');
    expect(canonicalJson('tökën')).toBe('"tökën"');
    expect(canonicalJson({ b: 1, a: 'x' })).toBe('{"a":"x","b":1}');

    const canonical = canonicalJson([saved]);
    expect(canonical).toContain('"token":"tökën"');
    expect(canonical).not.toContain('\\u00f6');
    expect(fingerprintConnections([saved])).toBe(sha256Hex(canonical));
    expect(fingerprintConnections([saved])).toBe(fingerprintConnections([clone(saved)]));
  });

  it('ignores object key order and changes when a credential or command changes', () => {
    const same = fingerprintConnections([saved]);
    const reordered = fingerprintConnections([reorderKeys(saved)]);

    expect(reordered).toBe(same);

    const newToken = clone(saved);
    if (newToken.auth.type !== 'bearer') {
      throw new Error('expected bearer auth');
    }
    newToken.auth.token = 'other-token';
    expect(fingerprintConnections([newToken])).not.toBe(same);

    const editedBody = clone(saved);
    editedBody.commands[0].body = '{"name":"demo"}';
    expect(fingerprintConnections([editedBody])).not.toBe(same);

    const enabled = clone(saved);
    enabled.commands[0].enabled = true;
    expect(fingerprintConnections([enabled])).not.toBe(same);
  });
});

describe('URScript string escape', () => {
  it('escapes quotes, backslashes, and line breaks inside a quoted literal', () => {
    expect(escapeUrScriptString('say "hi"\\next')).toBe('say \\"hi\\"\\\\next');
    expect(escapeUrScriptString('line1\nline2\tend\r')).toBe('line1\\nline2\\tend\\r');
    expect(quoteUrScriptString('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteUrScriptString('')).toBe('""');
  });
});

function summarize(commands: RestCommand[]): Array<Pick<RestCommand, 'presetKey' | 'name' | 'method' | 'path' | 'body'>> {
  return commands.map((command) => ({
    presetKey: command.presetKey,
    name: command.name,
    method: command.method,
    path: command.path,
    body: command.body,
  }));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Rebuild an object so its keys are not in alphabetical insertion order. */
function reorderKeys(connection: RestConnection): RestConnection {
  const command = connection.commands[0];
  return JSON.parse(`{
    "port": ${connection.port},
    "host": ${JSON.stringify(connection.host)},
    "commands": [{
      "presetKey": ${JSON.stringify(command.presetKey)},
      "enabled": ${command.enabled},
      "body": ${JSON.stringify(command.body)},
      "path": ${JSON.stringify(command.path)},
      "method": ${JSON.stringify(command.method)},
      "name": ${JSON.stringify(command.name)},
      "id": ${JSON.stringify(command.id)}
    }],
    "auth": {"token": ${JSON.stringify((connection.auth as { token: string }).token)}, "type": "bearer"},
    "basePath": ${JSON.stringify(connection.basePath)},
    "scheme": ${JSON.stringify(connection.scheme)},
    "kind": ${JSON.stringify(connection.kind)},
    "name": ${JSON.stringify(connection.name)},
    "id": ${JSON.stringify(connection.id)}
  }`) as RestConnection;
}
