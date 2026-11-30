import { fingerprintConnections } from '../models/fingerprint';
import { RestConnection } from '../models/rest-connection';
import { createRpcHandleScript, registerConnectionsIfChanged } from './register-connections';
import { XmlRpcCaller } from './xmlrpc-client';

describe('connection registration', () => {
  const saved = (): RestConnection => ({
    id: 'conn-1',
    name: 'UR',
    kind: 'ur',
    scheme: 'http',
    host: '10.0.0.8',
    port: 80,
    basePath: '/universal-robots/robot-api',
    auth: { type: 'bearer', token: 'secret-token' },
    commands: [
      {
        id: 'cmd-1',
        name: 'Power on',
        method: 'PUT',
        path: '/robotstate/v1/state',
        body: '{"action":"POWER_ON"}',
        enabled: false,
        presetKey: 'powerOn',
      },
    ],
  });

  it('writes only the rpc handle into the preamble', () => {
    const script = createRpcHandleScript().getScript();
    expect(script).toBe(
      'rest_api_rpc = rpc_factory("xmlrpc", "http://servicegateway/com.universal-robots/rest_api_connector/rest_api_connector-backend/xmlrpc/")',
    );
    expect(script).not.toContain('secret-token');
  });

  it('registers when the backend fingerprint differs and skips when it matches', async () => {
    const caller = new FakeCaller();
    const connection = saved();

    expect(await registerConnectionsIfChanged(caller, [connection])).toBeTrue();
    expect(caller.payloads.length).toBe(1);
    const parsed = JSON.parse(caller.payloads[0]) as RestConnection[];
    expect(parsed[0].auth).toEqual({ type: 'bearer', token: 'secret-token' });
    expect(parsed[0].commands[0].enabled).toBeFalse();
    expect(caller.remote).toBe(fingerprintConnections([connection]));

    expect(await registerConnectionsIfChanged(caller, [connection])).toBeFalse();
    expect(caller.payloads.length).toBe(1);

    connection.commands[0].enabled = true;
    expect(await registerConnectionsIfChanged(caller, [connection])).toBeTrue();
    const enabledPayload = JSON.parse(caller.payloads[1]) as RestConnection[];
    expect(enabledPayload[0].commands[0].enabled).toBeTrue();

    if (connection.auth.type === 'bearer') {
      connection.auth.token = 'other-token';
    }
    expect(await registerConnectionsIfChanged(caller, [connection])).toBeTrue();
    expect(caller.payloads[2]).toContain('other-token');
    expect(caller.payloads[2]).not.toContain('secret-token');
  });

  it('keeps an in-flight snapshot when the list changes before the backend answers', async () => {
    const caller = new FakeCaller();
    caller.holdFingerprint();
    const connection = saved();

    const first = registerConnectionsIfChanged(caller, [connection]);
    await caller.fingerprintStarted;
    if (connection.auth.type === 'bearer') {
      connection.auth.token = 'later-token';
    }
    const second = registerConnectionsIfChanged(caller, [connection]);
    caller.releaseFingerprint();

    expect(await first).toBeTrue();
    expect(await second).toBeTrue();
    expect(caller.payloads.length).toBe(2);
    expect(caller.payloads[0]).toContain('secret-token');
    expect(caller.payloads[0]).not.toContain('later-token');
    expect(caller.payloads[1]).toContain('later-token');
  });
});

class FakeCaller implements XmlRpcCaller {
  payloads: string[] = [];
  remote = '';
  fingerprintStarted: Promise<void>;
  private resolveStarted: () => void = () => undefined;
  private held = false;
  private resume: (() => void) | undefined;

  constructor() {
    this.fingerprintStarted = new Promise((resolve) => {
      this.resolveStarted = resolve;
    });
  }

  holdFingerprint(): void {
    this.held = true;
  }

  releaseFingerprint(): void {
    this.resume?.();
  }

  async call(method: string, ...params: string[]): Promise<string> {
    if (method === 'connections_fingerprint') {
      this.resolveStarted();
      if (this.held) {
        this.held = false;
        await new Promise<void>((resolve) => {
          this.resume = resolve;
        });
      }
      return this.remote;
    }
    if (method !== 'register_connections') {
      throw new Error(method);
    }
    this.payloads.push(params[0]);
    this.remote = fingerprintConnections(JSON.parse(params[0]) as RestConnection[]);
    return this.remote;
  }
}
