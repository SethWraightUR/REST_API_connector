import { ProgramNode, VariableDeclaration, VariableReference } from '@universal-robots/contribution-api';
import { HttpMethod } from '../../models/rest-connection';

export const REST_API_PROGRAM_NODE_TYPE = 'com-universal-robots-rest-api-connector-rest-api-program-node';

/** Empty command id is the Custom choice: one request typed on this node, not a saved command. */
export const CUSTOM_COMMAND_ID = '';

/**
 * One request in the program.
 * `commandId` is null until a command is chosen, and empty when Custom is selected.
 * `method`, `path`, and `body` are the Custom request. `body` is also the text sent for a saved command
 * when every part is typed, or `{"mission_id":"..."}` when enqueue mission uses a typed id.
 * `bodyFields` is each part of that body: typed text, or a string variable used when the program runs.
 * `pathFields` is each `{name}` in the path, filled the same way. Is licensed uses vendor id and product code.
 * `mission` is the enqueue id, or a string variable whose value is the id at runtime.
 * `variable` is the string that receives the response. A declaration is a variable this node creates.
 * A reference points at a string variable declared somewhere else in the program.
 */
export interface MissionSelection {
    selectedType: 'VALUE' | 'VARIABLE';
    /** Typed mission id, or the variable name last chosen. */
    value: string;
    /** Set when `selectedType` is VARIABLE so a rename still points at the same variable. */
    variable?: VariableReference;
}

export interface RestApiProgramNodeParameters {
    connectionId: string;
    commandId: string | null;
    method: HttpMethod;
    path: string;
    body: string;
    /** One entry per body part. Absent when the command has no parts to fill in. */
    bodyFields?: Record<string, MissionSelection>;
    /** One entry per `{name}` in the path. Absent when the path has no placeholders. */
    pathFields?: Record<string, MissionSelection>;
    mission?: MissionSelection;
    variable: VariableDeclaration | VariableReference;
}

export interface RestApiProgramNodeNode extends ProgramNode {
    type: typeof REST_API_PROGRAM_NODE_TYPE;
    parameters: RestApiProgramNodeParameters;
}
