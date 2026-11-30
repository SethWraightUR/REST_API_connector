/// <reference lib="webworker" />
import {
    isVariableDeclaration,
    isVariableReference,
    ProgramBehaviorAPI,
    ProgramBehaviors,
    ProgramNode,
    registerProgramBehavior,
    ValidationResponse,
    VariableDeclaration,
    VariableReference,
} from '@universal-robots/contribution-api';
import { RestApiApplicationNodeNode, REST_API_APPLICATION_NODE_TYPE } from '../REST-API-application-node/REST-API-application-node.node';
import { RestConnection } from '../../models/rest-connection';
import {
    generateRestProgramPreamble,
    generateRestProgramScript,
    normalizeRestProgramNode,
    ResolvedProgramVariable,
    restProgramNodeLabel,
    validateRestProgramNode,
} from './REST-API-program-node.logic';
import { RestApiProgramNodeNode } from './REST-API-program-node.node';

const behaviors: ProgramBehaviors<RestApiProgramNodeNode> = {
    programNodeLabel: async (node) => restProgramNodeLabel(node, await readConnections(), await readResolvedVariable(node)),
    factory: createProgramNode,
    generateCodePreamble: async (node) => generateRestProgramPreamble(node, await readResolvedVariable(node)),
    generateCodeBeforeChildren: async (node) =>
        generateRestProgramScript(
            node,
            await readConnections(),
            await readResolvedVariable(node),
            await readResolvedMission(node),
            await readResolvedBodyFields(node),
        ),
    validator: async (node): Promise<ValidationResponse> =>
        validateRestProgramNode(
            node,
            await readConnections(),
            await readResolvedVariable(node),
            await readResolvedMission(node),
            await readResolvedBodyFields(node),
        ),
    upgradeNode: nodeUpgrade,
};

registerProgramBehavior(behaviors);

let cachedBehaviorApi: ProgramBehaviorAPI | undefined;

async function createProgramNode(): Promise<RestApiProgramNodeNode> {
    const variable = await behaviorApi().variableService.createVariable('response', 'string');
    return normalizeRestProgramNode({ parameters: { variable } }, variable);
}

/**
 * Reads the application node the same way the grip-distance sample does.
 * Credentials stay there. This node only needs connection ids and the enabled commands.
 */
async function readConnections(): Promise<RestConnection[]> {
    try {
        const node = (await behaviorApi().applicationService.getApplicationNode(
            REST_API_APPLICATION_NODE_TYPE,
        )) as RestApiApplicationNodeNode;
        return Array.isArray(node?.connections) ? node.connections : [];
    } catch {
        return [];
    }
}

/** A declaration carries its own name. A reference is resolved from the program's variable list. */
async function readResolvedVariable(node: RestApiProgramNodeNode): Promise<ResolvedProgramVariable | undefined> {
    return resolveReference(node?.parameters?.variable);
}

/** String variables chosen for body parts or path parts, when a part uses one. */
async function readResolvedBodyFields(
    node: RestApiProgramNodeNode,
): Promise<Record<string, ResolvedProgramVariable | undefined>> {
    const resolved: Record<string, ResolvedProgramVariable | undefined> = {};
    for (const stored of [node?.parameters?.bodyFields, node?.parameters?.pathFields]) {
        if (!stored) {
            continue;
        }
        for (const [key, selection] of Object.entries(stored)) {
            if (selection?.selectedType === 'VARIABLE') {
                resolved[key] = await resolveReference(selection.variable);
            }
        }
    }
    return resolved;
}

/** The string variable chosen as the mission id, when enqueue mission uses one. */
async function readResolvedMission(node: RestApiProgramNodeNode): Promise<ResolvedProgramVariable | undefined> {
    const mission = node?.parameters?.mission;
    if (!mission || mission.selectedType !== 'VARIABLE') {
        return undefined;
    }
    return resolveReference(mission.variable);
}

async function resolveReference(variable: VariableDeclaration | VariableReference | undefined): Promise<ResolvedProgramVariable | undefined> {
    if (!isVariableReference(variable)) {
        return undefined;
    }
    try {
        const description = await behaviorApi().variableService.getVariableDescription(variable);
        if (!description?.name) {
            return undefined;
        }
        return {
            name: description.name,
            valueType: description.valueType,
            isDeleted: description.isDeleted === true,
            isSuppressed: description.programNodeMetadata?.isSuppressed === true,
        };
    } catch {
        return undefined;
    }
}

async function nodeUpgrade(loadedNode: ProgramNode): Promise<RestApiProgramNodeNode> {
    const existing = (loadedNode as Partial<RestApiProgramNodeNode>).parameters?.variable;
    // A reference already points at a variable. Creating another one here would add a stray `response`.
    const variable = isVariableDeclaration(existing)
        ? existing
        : isVariableReference(existing)
          ? { id: '', name: 'response', valueType: 'string' as const, _IDENTIFIER: 'VariableDeclaration' as const }
          : await behaviorApi().variableService.createVariable('response', 'string');
    return normalizeRestProgramNode(loadedNode, variable);
}

function behaviorApi(): ProgramBehaviorAPI {
    if (!cachedBehaviorApi) {
        cachedBehaviorApi = new ProgramBehaviorAPI(self);
    }
    return cachedBehaviorApi;
}
