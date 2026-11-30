import { CUSTOM_ELEMENTS_SCHEMA, SimpleChange } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { isVariableDeclaration, isVariableReference, ProgramPresenterAPI, VariableDeclaration, VariableDescriptionWithReference } from '@universal-robots/contribution-api';
import { createConnection, createUserCommand } from '../../models/connection-catalog';
import { RestCommand, RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import { RestApiProgramNodeComponent } from './REST-API-program-node.component';
import { COMMAND_FIELDS_DIALOG_TAG } from './command-fields-dialog/command-fields-dialog.model';
import { CUSTOM_REQUEST_DIALOG_TAG } from './custom-request-dialog/custom-request-dialog.model';
import { CUSTOM_COMMAND_ID, REST_API_PROGRAM_NODE_TYPE, RestApiProgramNodeNode } from './REST-API-program-node.node';

describe('RestApiProgramNodeComponent', () => {
    let fixture: ComponentFixture<RestApiProgramNodeComponent>;
    let component: RestApiProgramNodeComponent;
    let updateNode: jasmine.Spy;
    let createVariable: jasmine.Spy;
    let renameVariable: jasmine.Spy;
    let openCustomDialog: jasmine.Spy;
    let ur: RestConnection;
    let mir: RestConnection;
    let play: RestCommand;
    let loadProgram: RestCommand;
    let node: RestApiProgramNodeNode;
    let applicationNode: RestApiApplicationNodeNode;

    beforeEach(async () => {
        ur = createConnection('ur', { id: 'ur-1', name: 'Robot' });
        play = command(ur, 'play');
        loadProgram = command(ur, 'loadProgram');
        play.enabled = true;
        loadProgram.enabled = true;

        mir = createConnection('mir', { id: 'mir-1', name: 'Cart' });
        command(mir, 'status').enabled = true;
        command(mir, 'enqueueMission').enabled = true;

        applicationNode = {
            type: 'com-universal-robots-rest-api-connector-rest-api-application-node',
            version: '1.0.0',
            connections: [ur, mir],
        };
        node = programNode();

        await TestBed.configureTestingModule({
            declarations: [RestApiProgramNodeComponent],
            imports: [CommonModule, TranslateModule.forRoot({
                loader: {
                    provide: TranslateLoader,
                    useValue: {
                        getTranslation(): Observable<Record<string, string>> {
                            return of({});
                        },
                    },
                },
            })],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
        }).compileComponents();

        fixture = TestBed.createComponent(RestApiProgramNodeComponent);
        component = fixture.componentInstance;
        updateNode = jasmine.createSpy('updateNode').and.resolveTo(undefined);
        createVariable = jasmine.createSpy('createVariable').and.callFake(async (name: string) => declaration(name));
        renameVariable = jasmine.createSpy('renameVariable').and.callFake(async (variable: VariableDeclaration, name: string) => ({
            ...variable,
            name,
        }));
        openCustomDialog = jasmine.createSpy('openCustomDialog').and.resolveTo({ reason: 'CANCELLED' });
        component.presenterAPI = {
            dialogService: { openCustomDialog },
            applicationService: {
                getApplicationNode: jasmine.createSpy('getApplicationNode').and.resolveTo(applicationNode),
            },
            variableService: {
                createVariable,
                renameVariable,
                variables: () => of(programVariables()),
                getVariableDescription: () => Promise.resolve(undefined),
            },
            programNodeService: { updateNode },
        } as unknown as ProgramPresenterAPI;
        component.contributedNode = node;
    });

    it('creates the component', () => {
        expect(component).toBeTruthy();
    });

    it('offers the variable first, then the server and its enabled commands', async () => {
        node.parameters.connectionId = ur.id;
        await open();

        const dropdowns = Array.from(fixture.nativeElement.querySelectorAll('ur-dropdown')) as HTMLElement[];
        expect(dropdowns.map((dropdown) => dropdown.getAttribute('data-testid'))).toEqual([
            'variable-dropdown',
            'server-dropdown',
            'command-dropdown',
        ]);
        expect(component.variableOptions.map((option) => option.label)).toEqual(['response', 'status_text']);
        expect(component.variableSelection).toBe('response');
        expect(component.variableCreateLabel).toBe('presenter.rest-api.program.renameVariable');
        expect(component.serverOptions.map((option) => option.label)).toEqual(['Robot', 'Cart']);
        expect(component.commandOptions.map((option) => option.value)).toEqual([play.id, loadProgram.id, '__custom__']);
        expect(component.commandOptions.at(-1)?.label).toBe('presenter.rest-api.program.custom');
        expect(createVariable).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelector('[data-testid="configure-button"]')).toBeNull();
    });

    it('keeps a turned-off command visible and shows the body for load program', async () => {
        const powerOn = command(ur, 'powerOn');
        node.parameters.connectionId = ur.id;
        node.parameters.commandId = powerOn.id;
        await open();

        expect(component.commandOptions.find((option) => option.value === powerOn.id)?.invalid).toBeTrue();

        await component.selectCommand({ value: loadProgram.id });

        expect(node.parameters.commandId).toBe(loadProgram.id);
        expect(node.parameters.body).toBe('{"name":""}');
        expect(loadProgram.body).toBe('{"name":""}');
        expect(component.showCustomFields).toBeFalse();
        expect(component.bodyFields.map((field) => field.key)).toEqual(['name']);
        expect(fixture.nativeElement.querySelector('[data-testid="body-field-name"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('ur-textarea')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="configure-button"]')).toBeNull();
        expect(updateNode).toHaveBeenCalledWith(node);

        await component.setBodyField(component.bodyFields[0], { selectedType: 'VALUE', value: 'demo.urp' });
        expect(node.parameters.body).toBe('{"name":"demo.urp"}');
        expect(node.parameters.bodyFields?.name).toEqual({ selectedType: 'VALUE', value: 'demo.urp' });
        expect(loadProgram.body).toBe('{"name":""}');

        await component.setBodyField(component.bodyFields[0], { selectedType: 'VARIABLE', value: 'status_text' });
        expect(node.parameters.body).toBe('');
        expect(node.parameters.bodyFields?.name).toEqual({
            selectedType: 'VARIABLE',
            value: 'status_text',
            variable: { id: 'var-3', _IDENTIFIER: 'VariableReference' },
        });
    });

    it('edits the vendor id and product code in a dialog when is licensed is selected', async () => {
        const licensed = command(ur, 'isLicensed');
        licensed.enabled = true;
        node.parameters.connectionId = ur.id;
        await open();

        await component.selectCommand({ value: licensed.id });
        fixture.detectChanges();

        expect(component.pathFields.map((field) => field.key)).toEqual(['vendor_id', 'product_code']);
        expect(component.fieldsInDialog).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="fields-button"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-field-vendor_id"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-field-product_code"]')).toBeNull();
        expect(licensed.path).toBe('/license/v1/license/{vendor_id}/{product_code}');
        updateNode.calls.reset();

        await component.openCommandFieldsDialog();

        expect(openCustomDialog).toHaveBeenCalledOnceWith(
            COMMAND_FIELDS_DIALOG_TAG,
            jasmine.objectContaining({
                pathFields: [
                    { key: 'vendor_id', label: 'vendor_id', input: { selectedType: 'VALUE', value: '' } },
                    { key: 'product_code', label: 'product_code', input: { selectedType: 'VALUE', value: '' } },
                ],
                bodyFields: [],
            }),
            jasmine.objectContaining({ dialogSize: 'DEFAULT' }),
        );
        expect(updateNode).not.toHaveBeenCalled();

        openCustomDialog.and.resolveTo({
            reason: 'CONFIRMED',
            returnData: {
                pathFields: [
                    { key: 'vendor_id', label: 'Vendor id', input: { selectedType: 'VALUE', value: 'com.example' } },
                    { key: 'product_code', label: 'Product code', input: { selectedType: 'VARIABLE', value: 'status_text' } },
                ],
                bodyFields: [],
                variables: [],
                disabledTabs: [],
            },
        });
        await component.openCommandFieldsDialog();

        expect(node.parameters.pathFields?.vendor_id).toEqual({ selectedType: 'VALUE', value: 'com.example' });
        expect(node.parameters.pathFields?.product_code).toEqual({
            selectedType: 'VARIABLE',
            value: 'status_text',
            variable: { id: 'var-3', _IDENTIFIER: 'VariableReference' },
        });
        expect(updateNode).toHaveBeenCalledTimes(1);
        expect(component.pathFieldInput(component.pathFields[0])).toEqual({ selectedType: 'VALUE', value: 'com.example' });
    });

    it('edits the title and message in a dialog when display popup is selected', async () => {
        const popup = command(ur, 'displayPopup');
        popup.enabled = true;
        node.parameters.connectionId = ur.id;
        await open();

        await component.selectCommand({ value: popup.id });
        fixture.detectChanges();

        expect(component.bodyFields.map((field) => field.key)).toEqual(['title', 'message']);
        expect(component.fieldsInDialog).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="fields-button"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field-title"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field-message"]')).toBeNull();

        openCustomDialog.and.resolveTo({
            reason: 'CONFIRMED',
            returnData: {
                pathFields: [],
                bodyFields: [
                    { key: 'title', label: 'Title', input: { selectedType: 'VALUE', value: 'Hello' } },
                    { key: 'message', label: 'Message', input: { selectedType: 'VALUE', value: 'Ready' } },
                ],
                variables: [],
                disabledTabs: [],
            },
        });
        updateNode.calls.reset();
        await component.openCommandFieldsDialog();

        expect(node.parameters.body).toBe('{"title":"Hello","message":"Ready"}');
        expect(updateNode).toHaveBeenCalledTimes(1);
    });

    it('keeps the command fields when the dialog is cancelled', async () => {
        const popup = command(ur, 'displayPopup');
        popup.enabled = true;
        node.parameters.connectionId = ur.id;
        await open();
        await component.selectCommand({ value: popup.id });
        updateNode.calls.reset();

        openCustomDialog.and.resolveTo({ reason: 'CANCELLED' });
        await component.openCommandFieldsDialog();

        expect(node.parameters.bodyFields?.title).toEqual({ selectedType: 'VALUE', value: '' });
        expect(updateNode).not.toHaveBeenCalled();
    });

    it('keeps a single path or body field in the row', async () => {
        node.parameters.connectionId = ur.id;
        await open();

        await component.selectCommand({ value: loadProgram.id });
        fixture.detectChanges();

        expect(component.fieldsInDialog).toBeFalse();
        expect(fixture.nativeElement.querySelector('[data-testid="fields-button"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field-name"]')).not.toBeNull();
    });

    it('asks for a mission when enqueue mission is selected and does not edit the catalog body', async () => {
        const enqueue = command(mir, 'enqueueMission');
        node.parameters.connectionId = mir.id;
        await open();

        await component.selectCommand({ value: enqueue.id });
        fixture.detectChanges();

        expect(component.showMissionField).toBeTrue();
        expect(node.parameters.body).toBe('');
        expect(fixture.nativeElement.querySelector('[data-testid="mission-field"]')).not.toBeNull();

        await component.setMission({ selectedType: 'VALUE', value: ' m-1 ' });
        expect(component.missionInput).toEqual({ selectedType: 'VALUE', value: 'm-1' });
        expect(node.parameters.body).toBe('{"mission_id":"m-1"}');
        expect(enqueue.body).toBe('{"mission_id":""}');

        await component.setMission({ selectedType: 'VARIABLE', value: 'count' });
        expect(node.parameters.mission?.selectedType).toBe('VALUE');

        await component.setMission({ selectedType: 'VARIABLE', value: 'status_text' });
        expect(node.parameters.mission).toEqual({
            selectedType: 'VARIABLE',
            value: 'status_text',
            variable: { id: 'var-3', _IDENTIFIER: 'VariableReference' },
        });
        expect(node.parameters.body).toBe('');
        expect(component.missionInput).toEqual({ selectedType: 'VARIABLE', value: 'status_text' });
        expect(component.missionVariables.map((variable) => variable.name)).toEqual(['response', 'status_text']);
    });

    it('offers a Configure button instead of inline fields when Custom is selected', async () => {
        node.parameters.connectionId = ur.id;
        await open();

        await component.selectCommand({ value: '__custom__' });
        fixture.detectChanges();

        expect(node.parameters.commandId).toBe(CUSTOM_COMMAND_ID);
        expect(component.showCustomFields).toBeTrue();
        const configure = fixture.nativeElement.querySelector('[data-testid="configure-button"]') as HTMLElement;
        expect(configure).not.toBeNull();
        expect(configure.getAttribute('type')).toBe('cta');
        expect(fixture.nativeElement.querySelector('[data-testid="method-dropdown"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-input"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field"]')).toBeNull();
    });

    it('saves the custom method, path, and body when the dialog is confirmed', async () => {
        node.parameters.connectionId = ur.id;
        node.parameters.commandId = CUSTOM_COMMAND_ID;
        node.parameters.path = '/old';
        await open();
        updateNode.calls.reset();

        await component.openCustomRequestDialog();

        expect(openCustomDialog).toHaveBeenCalledOnceWith(
            CUSTOM_REQUEST_DIALOG_TAG,
            { method: 'GET', path: '/old', body: '' },
            jasmine.objectContaining({ dialogSize: 'DEFAULT' }),
        );
        expect(node.parameters.method).toBe('GET');
        expect(updateNode).not.toHaveBeenCalled();

        openCustomDialog.and.resolveTo({
            reason: 'CONFIRMED',
            returnData: { method: 'POST', path: '/hook', body: '{"a":1}' },
        });
        await component.openCustomRequestDialog();

        expect(node.parameters.method).toBe('POST');
        expect(node.parameters.path).toBe('/hook');
        expect(node.parameters.body).toBe('{"a":1}');
        expect(updateNode).toHaveBeenCalledWith(node);
    });

    it('keeps the custom request when the dialog is cancelled or returns an unknown method', async () => {
        node.parameters.connectionId = ur.id;
        node.parameters.commandId = CUSTOM_COMMAND_ID;
        node.parameters.path = '/kept';
        await open();

        openCustomDialog.and.resolveTo({ reason: 'CANCELLED' });
        await component.openCustomRequestDialog();
        openCustomDialog.and.resolveTo({ reason: 'CONFIRMED', returnData: { method: 'TRACE', path: '/x', body: '' } });
        await component.openCustomRequestDialog();

        expect(node.parameters.path).toBe('/kept');
        expect(node.parameters.method).toBe('GET');
    });

    it('clears a command that does not belong to the newly selected server', async () => {
        node.parameters.connectionId = ur.id;
        node.parameters.commandId = play.id;
        node.parameters.path = '/kept';
        await open();

        await component.selectServer({ value: mir.id });

        expect(node.parameters.connectionId).toBe(mir.id);
        expect(node.parameters.commandId).toBeNull();
        expect(node.parameters.path).toBe('/kept');
        expect(component.commandOptions.map((option) => option.label)).toEqual([
            'Get status',
            'Enqueue mission',
            'presenter.rest-api.program.custom',
        ]);

        await component.selectCommand({ value: '__custom__' });
        await component.selectServer({ value: ur.id });

        expect(node.parameters.commandId).toBe(CUSTOM_COMMAND_ID);
        expect(node.parameters.path).toBe('/kept');
    });

    it('lists variables that arrive after the row is shown', async () => {
        const stream = new Subject<VariableDescriptionWithReference[]>();
        component.presenterAPI.variableService.variables = () => stream.asObservable();
        await open();

        expect(component.variableOptions.map((option) => option.label)).toEqual(['response']);

        stream.next(programVariables());

        expect(component.variableOptions.map((option) => option.label)).toEqual(['response', 'status_text']);
    });

    it('selects an existing string variable and can create a new one after that', async () => {
        await open();

        await component.selectVariable({ value: 'status_text' });

        expect(isVariableReference(node.parameters.variable)).toBeTrue();
        expect(node.parameters.variable).toEqual({ id: 'var-3', _IDENTIFIER: 'VariableReference' });
        expect(component.variableSelection).toBe('status_text');
        expect(component.variableCreateIcon).toBe('plus');
        expect(updateNode).toHaveBeenCalledWith(node);

        await component.selectVariable({ value: 'count' });
        expect(node.parameters.variable).toEqual({ id: 'var-3', _IDENTIFIER: 'VariableReference' });
        expect(component.variableSelection).toBe('status_text');

        await component.createVariable(' status_text ');
        expect(createVariable).not.toHaveBeenCalled();

        await component.createVariable('reply');
        expect(createVariable).toHaveBeenCalledWith('reply', 'string');
        expect(isVariableDeclaration(node.parameters.variable) && node.parameters.variable.name).toBe('reply');
    });

    it('shows no body field for a user-written command and renames the string variable', async () => {
        const other = createConnection('other', { id: 'other-1', name: 'Hook' });
        const ping = createUserCommand({ id: 'ping', name: 'Ping', method: 'GET', path: '/ping', body: 'saved-body' });
        other.commands = [ping];
        applicationNode.connections = [other];
        node.parameters.connectionId = other.id;
        await open();
        await component.selectCommand({ value: ping.id });

        expect(component.bodyFields).toEqual([]);
        expect(component.showCustomFields).toBeFalse();
        expect(node.parameters.body).toBe('');

        await component.createVariable(' reply_text ');

        expect(renameVariable).toHaveBeenCalledWith(jasmine.objectContaining({ name: 'response', valueType: 'string' }), 'reply_text');
        expect(createVariable).not.toHaveBeenCalled();
        expect(isVariableDeclaration(node.parameters.variable) && node.parameters.variable.name).toBe('reply_text');

        await component.createVariable('   ');
        expect(isVariableDeclaration(node.parameters.variable) && node.parameters.variable.name).toBe('reply_text');
        expect(renameVariable).toHaveBeenCalledTimes(1);
    });

    async function open(): Promise<void> {
        await component.ngOnChanges({
            presenterAPI: new SimpleChange(undefined, component.presenterAPI, true),
            contributedNode: new SimpleChange(undefined, node, true),
        });
        fixture.detectChanges();
    }
});

function programNode(): RestApiProgramNodeNode {
    return {
        type: REST_API_PROGRAM_NODE_TYPE,
        version: '1.0.1',
        allowsChildren: false,
        parameters: {
            connectionId: '',
            commandId: null,
            method: 'GET',
            path: '',
            body: '',
            variable: declaration('response'),
        },
    };
}

function programVariables(): VariableDescriptionWithReference[] {
    return [
        described('response', 'var-1', 'string'),
        described('count', 'var-2', 'integer'),
        described('status_text', 'var-3', 'string'),
    ];
}

function described(name: string, id: string, valueType: VariableDeclaration['valueType']): VariableDescriptionWithReference {
    return {
        name,
        valueType,
        reference: { id, _IDENTIFIER: 'VariableReference' },
    };
}

function declaration(name: string): VariableDeclaration {
    return {
        id: 'var-1',
        name,
        valueType: 'string',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

function command(connection: RestConnection, presetKey: string): RestCommand {
    const found = connection.commands.find((item) => item.presetKey === presetKey);
    if (!found) {
        throw new Error(`missing ${presetKey}`);
    }
    return found;
}
