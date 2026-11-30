/// <reference lib="webworker" />
import { ApplicationBehaviorAPI, ApplicationBehaviors, ApplicationNode, registerApplicationBehavior } from '@universal-robots/contribution-api';
import { backendXmlRpcUrl, createRpcHandleScript, registerConnectionsIfChanged } from '../../backend/register-connections';
import { RestXmlRpcClient } from '../../backend/xmlrpc-client';
import { RestConnection } from '../../models/rest-connection';
import {
    createRestApiApplicationNode,
    migrateRestApiApplicationNode,
    RestApiApplicationNodeNode,
} from './REST-API-application-node.node';

const createApplicationNode = (): RestApiApplicationNodeNode => createRestApiApplicationNode();

/**
 * PolyScope runs this in the behavior worker when it builds the program, including at program start.
 * The worker has the application node, so credentials can be registered without putting them in the script.
 * The check skips register_connections when the backend already has this list.
 */
const generatePreambleScriptCode = async (node: RestApiApplicationNodeNode) => {
    await registerSavedConnections(node.connections ?? []);
    return createRpcHandleScript();
};

const upgradeApplicationNode = (loadedNode: ApplicationNode, defaultNode: RestApiApplicationNodeNode): RestApiApplicationNodeNode =>
    migrateRestApiApplicationNode(loadedNode, defaultNode);

const downgradeApplicationNode = (loadedNode: ApplicationNode, defaultNode: RestApiApplicationNodeNode): RestApiApplicationNodeNode =>
    migrateRestApiApplicationNode(loadedNode, defaultNode);

const behaviors: ApplicationBehaviors = {
    factory: createApplicationNode,
    generatePreamble: generatePreambleScriptCode,
    upgradeNode: upgradeApplicationNode,
    downgradeNode: downgradeApplicationNode,
};

registerApplicationBehavior(behaviors);

let cachedBehaviorApi: ApplicationBehaviorAPI | undefined;

async function registerSavedConnections(connections: readonly RestConnection[]): Promise<void> {
    try {
        const client = new RestXmlRpcClient(backendXmlRpcUrl(behaviorApi()));
        await registerConnectionsIfChanged(client, connections);
    } catch {
        // A restarted or unreachable backend is retried the next time the program is built.
    }
}

function behaviorApi(): ApplicationBehaviorAPI {
    if (!cachedBehaviorApi) {
        cachedBehaviorApi = new ApplicationBehaviorAPI(self);
    }
    return cachedBehaviorApi;
}
