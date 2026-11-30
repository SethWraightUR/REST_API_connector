import { ApplicationNode } from '@universal-robots/contribution-api';
import { appendMissingPresetCommands, assignUniqueConnectionNames } from '../../models/connection-catalog';
import { RestConnection } from '../../models/rest-connection';

export interface RestApiApplicationNodeNode extends ApplicationNode {
  type: string;
  version: string;
  connections: RestConnection[];
}

export const REST_API_APPLICATION_NODE_TYPE = 'com-universal-robots-rest-api-connector-rest-api-application-node';

export function createRestApiApplicationNode(): RestApiApplicationNodeNode {
  return {
    type: REST_API_APPLICATION_NODE_TYPE,
    version: '1.0.0',
    connections: [],
  };
}

/** Keep saved servers when the node is loaded. A missing list becomes an empty one. Repeated names are made unique. */
export function migrateRestApiApplicationNode(
  loadedNode: ApplicationNode,
  defaults: RestApiApplicationNodeNode,
): RestApiApplicationNodeNode {
  const loaded = loadedNode as Partial<RestApiApplicationNodeNode>;
  const connections = Array.isArray(loaded.connections) ? loaded.connections : [];
  return {
    ...defaults,
    ...loaded,
    type: defaults.type,
    version: defaults.version,
    connections: appendMissingPresetCommands(assignUniqueConnectionNames(connections)),
  };
}
