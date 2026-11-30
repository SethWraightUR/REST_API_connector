/** How a saved server authenticates. Credentials stay on the connection and are never written into URScript. */
export type RestAuth =
  | { type: 'none' }
  | { type: 'basic'; username: string; password: string }
  | { type: 'bearer'; token: string }
  | { type: 'apiKey'; header: string; value: string };

export type ConnectionKind = 'ur' | 'mir' | 'other';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

/**
 * One request stored on a connection.
 * `presetKey` is empty when the user wrote the command. The name is what the dropdowns show.
 * `body` may be empty for GET and DELETE.
 * `bodyVariable` is set on a user-written command whose body is the value of an application variable.
 * It holds that variable's name, and `body` is empty while it is set.
 */
export interface RestCommand {
  id: string;
  name: string;
  method: HttpMethod;
  path: string;
  body: string;
  bodyVariable?: string;
  enabled: boolean;
  presetKey: string;
}

/**
 * A server the application node saves.
 * UR and MiR connections start from a built-in catalog. Other starts with no commands.
 */
export interface RestConnection {
  id: string;
  name: string;
  kind: ConnectionKind;
  scheme: 'http' | 'https';
  host: string;
  port: number;
  basePath: string;
  auth: RestAuth;
  commands: RestCommand[];
}
