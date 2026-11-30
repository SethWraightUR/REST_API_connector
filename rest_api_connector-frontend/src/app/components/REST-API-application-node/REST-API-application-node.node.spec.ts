import { ApplicationNode } from '@universal-robots/contribution-api';
import { createRestApiApplicationNode, migrateRestApiApplicationNode } from './REST-API-application-node.node';

describe('REST API application node', () => {
  it('starts with an empty connection list', () => {
    expect(createRestApiApplicationNode()).toEqual({
      type: 'com-universal-robots-rest-api-connector-rest-api-application-node',
      version: '1.0.0',
      connections: [],
    });
  });

  it('keeps saved connections when a loaded node is migrated', () => {
    const defaults = createRestApiApplicationNode();
    const migrated = migrateRestApiApplicationNode(
      {
        type: 'old',
        version: '0.0.1',
        connections: [{ id: 'conn-1' }],
      } as ApplicationNode,
      defaults,
    );

    expect(migrated.type).toBe(defaults.type);
    expect(migrated.version).toBe('1.0.0');
    expect(migrated.connections).toEqual([{ id: 'conn-1' } as never]);
  });

  it('uses an empty list when the loaded node has none', () => {
    const migrated = migrateRestApiApplicationNode({ type: 'x', version: '1.0.0' }, createRestApiApplicationNode());
    expect(migrated.connections).toEqual([]);
  });

  it('gives loaded servers unique names', () => {
    const migrated = migrateRestApiApplicationNode(
      {
        type: 'old',
        version: '0.0.1',
        connections: [
          { id: 'a', name: 'UR' },
          { id: 'b', name: 'UR' },
          { id: 'c', name: 'MiR' },
        ],
      } as ApplicationNode,
      createRestApiApplicationNode(),
    );

    expect(migrated.connections.map((connection) => connection.name)).toEqual(['UR', 'UR 2', 'MiR']);
  });

  it('adds UR commands that a saved server does not have yet', () => {
    const migrated = migrateRestApiApplicationNode(
      {
        type: 'old',
        version: '0.0.1',
        connections: [
          {
            id: 'ur-1',
            name: 'UR',
            kind: 'ur',
            commands: [{ id: 'power', presetKey: 'powerOn', name: 'Power on', enabled: true }],
          },
        ],
      } as ApplicationNode,
      createRestApiApplicationNode(),
    );

    const connection = migrated.connections[0];
    expect(connection.commands[0].id).toBe('power');
    expect(connection.commands[0].presetKey).toBe('powerOn');
    expect(connection.commands[0].enabled).toBeTrue();
    expect(connection.commands.some((command) => command.presetKey === 'shutdown' && command.enabled === false)).toBeTrue();
    expect(connection.commands.filter((command) => command.presetKey === 'powerOn').length).toBe(1);
  });
});
