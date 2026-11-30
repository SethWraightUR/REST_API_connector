import { ScriptBuilder } from '@universal-robots/contribution-api';
import { URCAP_ID, VENDOR_ID } from '../../generated/contribution-constants';
import { fingerprintConnections } from '../models/fingerprint';
import { RestConnection } from '../models/rest-connection';
import { browserXmlRpcUrl, XmlRpcCaller } from './xmlrpc-client';

/** Program nodes call this handle. The preamble assigns it and nothing else. */
export const REST_API_RPC_VARIABLE = 'rest_api_rpc';

/**
 * URL the robot uses. The controller reaches the container through the service gateway.
 * This string is the only thing written into URScript.
 */
export const REST_API_ROBOT_XMLRPC_URL =
  'http://servicegateway/com.universal-robots/rest_api_connector/rest_api_connector-backend/xmlrpc/';

const BACKEND_CONTAINER = 'rest_api_connector-backend';
const XMLRPC_INGRESS = 'xmlrpc';

export interface ContainerUrlSource {
  getContainerContributionURL(vendorId: string, urcapId: string, containerName: string, serviceName: string): string;
}

/** Ingress URL the presenter or worker can call with fetch. */
export function backendXmlRpcUrl(source: ContainerUrlSource): string {
  const path = source.getContainerContributionURL(VENDOR_ID, URCAP_ID, BACKEND_CONTAINER, XMLRPC_INGRESS);
  return browserXmlRpcUrl(path);
}

/**
 * URScript preamble. Credentials are not interpolated here.
 * Registration happens beside this, over XML-RPC, and only the handle is returned.
 */
export function createRpcHandleScript(): ScriptBuilder {
  const builder = new ScriptBuilder();
  builder.addStatements(`${REST_API_RPC_VARIABLE} = rpc_factory("xmlrpc", "${REST_API_ROBOT_XMLRPC_URL}")`);
  return builder;
}

let registrationTail: Promise<unknown> = Promise.resolve();

/**
 * Send the connection list only when the backend hash differs.
 * The payload is snapshotted when the queued call starts, before any network wait,
 * so an in-flight check cannot overwrite a later edit with an older list.
 * Disabled commands stay in the payload: the fingerprint covers their enabled flags.
 * An empty backend fingerprint (the state after a container restart) does not match,
 * so the list is sent once.
 */
export function registerConnectionsIfChanged(
  caller: XmlRpcCaller,
  connections: readonly RestConnection[],
): Promise<boolean> {
  const run = registrationTail.then(() => compareAndRegister(caller, connections));
  registrationTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function compareAndRegister(caller: XmlRpcCaller, connections: readonly RestConnection[]): Promise<boolean> {
  const payload = JSON.stringify(connections);
  const local = fingerprintConnections(JSON.parse(payload) as RestConnection[]);
  const remote = (await caller.call('connections_fingerprint')).trim();
  if (remote === local) {
    return false;
  }
  const registered = (await caller.call('register_connections', payload)).trim();
  if (registered !== local) {
    console.warn('REST API connector backend fingerprint did not match the saved connections');
  }
  return true;
}
