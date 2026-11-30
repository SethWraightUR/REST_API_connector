import { CUSTOM_ELEMENTS_SCHEMA, SimpleChange } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject, Observable, of } from 'rxjs';
import { ApplicationPresenterAPI } from '@universal-robots/contribution-api';
import { decodeXmlText } from '../../backend/xmlrpc-client';
import { createConnection, createUserCommand } from '../../models/connection-catalog';
import { fingerprintConnections } from '../../models/fingerprint';
import { RestCommand, RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeComponent } from './REST-API-application-node.component';
import { createRestApiApplicationNode } from './REST-API-application-node.node';

describe('RestApiApplicationNodeComponent', () => {
    let fixture: ComponentFixture<RestApiApplicationNodeComponent>;
    let component: RestApiApplicationNodeComponent;
    let updateNode: jasmine.Spy;
    let openConfirmCancelDialog: jasmine.Spy;
    let remoteFingerprint: string;
    let fetchSpy: jasmine.Spy;

    beforeEach(async () => {
        remoteFingerprint = '';
        fetchSpy = spyOn(window, 'fetch').and.callFake(async (_input: RequestInfo | URL, init?: RequestInit) => {
            const body = String(init?.body ?? '');
            const method = /<methodName>([^<]+)<\/methodName>/.exec(body)?.[1] ?? '';
            if (method === 'register_connections') {
                const encoded = /<string>([\s\S]*?)<\/string>/.exec(body)?.[1] ?? '[]';
                remoteFingerprint = fingerprintConnections(JSON.parse(decodeXmlText(encoded)) as RestConnection[]);
            }
            const value = method === 'connections_fingerprint' || method === 'register_connections' ? remoteFingerprint : '';
            return new Response(xmlString(value), { status: 200 });
        });

        await TestBed.configureTestingModule({
            declarations: [RestApiApplicationNodeComponent],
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

        fixture = TestBed.createComponent(RestApiApplicationNodeComponent);
        component = fixture.componentInstance;
        updateNode = jasmine.createSpy('updateNode').and.resolveTo(undefined);
        openConfirmCancelDialog = jasmine.createSpy('openConfirmCancelDialog').and.resolveTo({ reason: 'CONFIRMED' });
        component.applicationAPI = {
            applicationNodeService: { updateNode },
            dialogService: { openConfirmCancelDialog },
            getContainerContributionURL: () =>
                'servicegateway/com.universal-robots/rest_api_connector/rest_api_connector-backend/xmlrpc',
        } as unknown as ApplicationPresenterAPI;
        component.applicationNode = createRestApiApplicationNode();
        fixture.detectChanges();
    });

    it('creates the component', () => {
        expect(component).toBeTruthy();
        expect(fixture.nativeElement.querySelector('[data-testid="empty-connections"]')).not.toBeNull();
    });

    it('copies a disabled UR catalog and registers again only when the list changes', async () => {
        await component.addConnection('ur');

        const connection = component.applicationNode.connections[0];
        expect(connection.kind).toBe('ur');
        expect(connection.auth).toEqual({ type: 'bearer', token: '' });
        expect(connection.commands.length).toBeGreaterThan(0);
        expect(connection.commands.every((command) => command.enabled === false)).toBeTrue();
        expect(updateNode).toHaveBeenCalledWith(component.applicationNode);
        expect(registerCount()).toBe(1);
        expect(String(fetchSpy.calls.mostRecent().args[0])).toContain(
            'http://servicegateway/com.universal-robots/rest_api_connector/rest_api_connector-backend/xmlrpc/',
        );

        await component.saveNode();
        expect(registerCount()).toBe(1);

        component.setText(connection, 'host', '10.0.0.8');
        await component.saveNode();
        expect(connection.host).toBe('10.0.0.8');
        expect(registerCount()).toBe(2);

        const powerOn = connection.commands[0];
        await component.setCommandEnabled(powerOn, true);
        expect(powerOn.enabled).toBeTrue();
        expect(powerOn.method).toBe('PUT');
        expect(powerOn.path).toBe('/robotstate/v1/state');
        component.updateUserCommand(connection, powerOn, { path: '/nope' });
        expect(powerOn.path).toBe('/robotstate/v1/state');

        const play = connection.commands.find((command) => command.presetKey === 'play');
        const load = connection.commands.find((command) => command.presetKey === 'loadProgram');
        expect(play).toBeDefined();
        expect(load).toBeDefined();
        expect(play?.body).toBe('{"action":"play"}');
        expect(load?.body).toBe('{"name":""}');
        const licensed = connection.commands.find((command) => command.presetKey === 'isLicensed');
        expect(licensed?.path).toBe('/license/v1/license/{vendor_id}/{product_code}');
        await component.saveNode();
        expect(load?.body).toBe('{"name":""}');
        expect(registerCount()).toBe(3);
    });

    it('copies a disabled MiR catalog and replaces the commands when the kind changes', async () => {
        await component.addConnection('mir');
        const original = component.applicationNode.connections[0];
        expect(original.basePath).toBe('/api/v2.0.0');
        expect(original.auth).toEqual({ type: 'basic', username: '', password: '' });
        expect(original.commands.every((command) => command.enabled === false)).toBeTrue();
        expect(original.commands.some((command) => command.presetKey === 'enqueueMission')).toBeTrue();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('ur-textarea')).toBeNull();

        original.name = 'Line 2';
        original.host = '10.1.0.4';
        await component.changeKind(original, 'other');

        const updated = component.applicationNode.connections[0];
        expect(updated.id).toBe(original.id);
        expect(updated.name).toBe('Line 2');
        expect(updated.host).toBe('10.1.0.4');
        expect(updated.kind).toBe('other');
        expect(updated.commands).toEqual([]);
        expect(updated.auth).toEqual({ type: 'none' });
    });

    it('aligns every delete button with the right edge of the server list', async () => {
        await component.addConnection('ur');
        await component.addConnection('mir');
        const [shortName, longName] = component.applicationNode.connections;
        shortName.name = 'A';
        longName.name = 'A much longer server name';
        fixture.detectChanges();

        const shortDelete = buttonBox(`delete-${shortName.id}`);
        const longDelete = buttonBox(`delete-${longName.id}`);
        const list = fixture.nativeElement.querySelector('.connection-list').getBoundingClientRect();

        expect(shortDelete.right).toBeCloseTo(longDelete.right, 0);
        expect(shortDelete.right).toBeCloseTo(list.right, 0);
        expect(buttonBox(`select-${shortName.id}`).left).toBeCloseTo(buttonBox(`select-${longName.id}`).left, 0);
    });

    it('places Basic and Bearer inputs under the authentication dropdown', async () => {
        await component.addConnection('other');
        const connection = component.applicationNode.connections[0];

        await component.setAuthType(connection, 'bearer');
        fixture.detectChanges();
        const bearerLabels = fieldLabels();
        expect(bearerLabels.indexOf('presenter.rest-api.token')).toBeGreaterThan(bearerLabels.indexOf('presenter.rest-api.authType'));

        await component.setAuthType(connection, 'basic');
        fixture.detectChanges();
        const basicLabels = fieldLabels();
        const authIndex = basicLabels.indexOf('presenter.rest-api.authType');
        expect(basicLabels.indexOf('presenter.rest-api.username')).toBeGreaterThan(authIndex);
        expect(basicLabels.indexOf('presenter.rest-api.password')).toBeGreaterThan(basicLabels.indexOf('presenter.rest-api.username'));
    });

    it('lets an Other connection add, edit, and delete enabled commands', async () => {
        await component.addConnection('other');
        const connection = component.applicationNode.connections[0];
        expect(connection.commands).toEqual([]);

        await component.addUserCommand(connection);
        const command = connection.commands[0];
        expect(command.enabled).toBeTrue();
        expect(command.presetKey).toBe('');
        expect(command.name).toBe('New command');

        await component.setUserMethod(connection, command, 'POST');
        component.updateUserCommand(connection, command, { path: '/hook', body: '{"ok":true}' });
        await component.saveNode();
        expect(command.method).toBe('POST');
        expect(command.path).toBe('/hook');
        expect(command.body).toBe('{"ok":true}');
        expect(command.enabled).toBeTrue();

        await component.setAuthType(connection, 'apiKey');
        component.setAuthField(connection, 'header', 'X-Token');
        component.setAuthField(connection, 'value', 'secret');
        await component.saveNode();
        expect(connection.auth).toEqual({ type: 'apiKey', header: 'X-Token', value: 'secret' });

        await component.deleteUserCommand(connection, command.id);
        expect(connection.commands).toEqual([]);

        await component.deleteConnection(connection.id);
        expect(openConfirmCancelDialog).toHaveBeenCalled();
        expect(component.applicationNode.connections).toEqual([]);
    });

    it('lets UR and MiR servers add, edit, and delete custom commands next to the predefined ones', async () => {
        for (const kind of ['ur', 'mir'] as const) {
            await component.addConnection(kind);
            const connection = component.applicationNode.connections.at(-1) as RestConnection;
            const presets = connection.commands.length;
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('[data-testid="add-command"]')).not.toBeNull();

            await component.addUserCommand(connection);
            expect(connection.commands.length).toBe(presets + 1);
            const custom = connection.commands.at(-1) as RestCommand;
            expect(custom.presetKey).toBe('');
            expect(custom.enabled).toBeTrue();

            await component.setUserMethod(connection, custom, 'POST');
            component.updateUserCommand(connection, custom, { name: 'Hook', path: '/hook' });
            expect(custom.method).toBe('POST');
            expect(custom.path).toBe('/hook');
            expect(connection.commands.filter((command) => command.presetKey !== '').every((command) => !command.enabled)).toBeTrue();

            const preset = connection.commands[0];
            await component.deleteUserCommand(connection, preset.id);
            expect(connection.commands.length).toBe(presets + 1);

            await component.deleteUserCommand(connection, custom.id);
            expect(connection.commands.length).toBe(presets);
        }
    });

    it('gives a custom command a body that is typed text or an application variable', async () => {
        const variables = new BehaviorSubject<Record<string, unknown>>({
            payload: { variable: { name: 'payload', valueType: 'string' }, value: '{"a":1}' },
            count: { variable: { name: 'count', valueType: 'integer' }, value: 3 },
        });
        (component.applicationAPI as unknown as { applicationVariablesService: unknown }).applicationVariablesService = {
            applicationVariables: () => variables,
        };
        component.ngOnChanges({ applicationAPI: new SimpleChange(undefined, component.applicationAPI, true) });
        expect(component.bodyVariables.map((variable) => variable.name)).toEqual(['payload']);

        await component.addConnection('ur');
        const connection = component.applicationNode.connections[0];
        await component.addUserCommand(connection);
        const command = connection.commands.at(-1) as RestCommand;
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('[data-testid="command-body"]')).not.toBeNull();
        expect(component.bodyInput(command)).toEqual({ selectedType: 'VALUE', value: '' });

        component.setUserBody(command, { selectedType: 'VALUE', value: '{"x":1}' });
        expect(command.body).toBe('{"x":1}');
        expect(command.bodyVariable).toBeUndefined();

        await component.setUserBody(command, { selectedType: 'VARIABLE', value: 'payload' });
        expect(command.bodyVariable).toBe('payload');
        expect(command.body).toBe('');
        expect(component.bodyInput(command)).toEqual({ selectedType: 'VARIABLE', value: 'payload' });
        expect(updateNode).toHaveBeenCalled();

        await component.setUserBody(command, { selectedType: 'VARIABLE', value: 'count' });
        expect(command.bodyVariable).toBe('payload');

        component.setUserBody(command, { selectedType: 'VALUE', value: 'hand' });
        expect(command.bodyVariable).toBeUndefined();
        expect(command.body).toBe('hand');

        const preset = connection.commands[0];
        component.setUserBody(preset, { selectedType: 'VALUE', value: 'nope' });
        expect(preset.body).not.toBe('nope');
    });

    it('keeps custom command names unique on a server', async () => {
        await component.addConnection('mir');
        await component.addConnection('ur');
        const [mir, ur] = component.applicationNode.connections;

        await component.addUserCommand(mir);
        await component.addUserCommand(mir);
        await component.addUserCommand(mir);
        const [first, second, third] = mir.commands.filter((command) => command.presetKey === '');
        expect([first.name, second.name, third.name]).toEqual(['New command', 'New command 2', 'New command 3']);

        expect(component.commandNameValidator(mir, second)('New command')).toBe('presenter.rest-api.commandNameTaken');
        expect(component.commandNameValidator(mir, second)('  ')).toBe('presenter.rest-api.commandNameRequired');
        expect(component.commandNameValidator(mir, second)('New command 2')).toBeNull();
        expect(component.commandNameValidator(mir, second)('Hook')).toBeNull();

        component.setCommandNameDraft(second, 'New command');
        await component.commitCommandName(mir, second);
        expect(second.name).toBe('New command 2');
        expect(component.commandNameDraft(second)).toBe('New command 2');

        component.setCommandNameDraft(second, '  Hook ');
        await component.commitCommandName(mir, second);
        expect(second.name).toBe('Hook');

        component.updateUserCommand(mir, third, { name: 'New command' });
        expect(third.name).toBe('New command 3');

        // Another server and a preset command may use the same name.
        await component.addUserCommand(ur);
        expect(ur.commands.at(-1)?.name).toBe('New command');
        component.updateUserCommand(mir, third, { name: ur.commands[0].name });
        expect(third.name).toBe(ur.commands[0].name);
    });

    it('gives every added server a unique name and rejects a duplicate rename', async () => {
        await component.addConnection('ur');
        await component.addConnection('ur');
        await component.addConnection('mir');

        expect(component.applicationNode.connections.map((connection) => connection.name)).toEqual(['UR', 'UR 2', 'MiR']);

        const first = component.applicationNode.connections[0];
        component.selectConnection(first.id);
        component.nameDraft = 'MiR';
        await component.commitName(first);
        expect(first.name).toBe('UR');
        expect(component.nameDraft).toBe('UR');
        expect(component.serverNameValidators[0]('MiR')).toBe('presenter.rest-api.nameTaken');
        expect(component.serverNameValidators[0]('   ')).toBe('presenter.rest-api.nameRequired');
        expect(component.serverNameValidators[0]('A much longer server name')).toBe('presenter.rest-api.nameTooLong');

        component.nameDraft = 'A much longer server name';
        await component.commitName(first);
        expect(first.name).toBe('UR');
        expect(component.nameDraft).toBe('UR');

        component.nameDraft = '  Line 2  ';
        await component.commitName(first);
        expect(first.name).toBe('Line 2');
        expect(component.nameDraft).toBe('Line 2');
        expect(component.serverNameValidators[0]('Line 2')).toBeNull();

        await component.addConnection('ur');
        expect(component.applicationNode.connections.map((connection) => connection.name)).toEqual(['Line 2', 'UR 2', 'MiR', 'UR']);
    });

    it('renames duplicate servers already stored on the node', async () => {
        const first = createConnection('ur', { id: 'ur-1', name: 'UR' });
        const second = createConnection('mir', { id: 'mir-1', name: 'UR' });
        component.applicationNode = { ...component.applicationNode, connections: [first, second] };
        component.ngOnChanges({
            applicationNode: new SimpleChange(undefined, component.applicationNode, false),
        });
        await fixture.whenStable();

        expect(component.applicationNode.connections.map((connection) => connection.name)).toEqual(['UR', 'UR 2']);
        expect(updateNode).toHaveBeenCalled();
    });

    it('renames repeated and blank custom commands already stored on a server', async () => {
        const ur = createConnection('ur', { id: 'ur-1', name: 'UR' });
        const mk = (name: string) => createUserCommand({ name, method: 'GET', path: '/x' });
        const [a, b, c, d] = [mk('Hook'), mk('Hook'), mk('  '), mk('Hook 2')];
        ur.commands = [...ur.commands, a, b, c, d];
        const other = createConnection('other', { id: 'o-1', name: 'Other' });
        const same = mk('Hook');
        other.commands = [same];
        component.applicationNode = { ...component.applicationNode, connections: [ur, other] };
        component.ngOnChanges({
            applicationNode: new SimpleChange(undefined, component.applicationNode, false),
        });
        await fixture.whenStable();

        const names = (id: string) => component.applicationNode.connections.find((item) => item.id === id)?.commands
            .filter((command) => command.presetKey === '').map((command) => command.name);
        expect(names('ur-1')).toEqual(['Hook', 'Hook 3', 'New command', 'Hook 2']);
        expect(names('o-1')).toEqual(['Hook']);
        expect(updateNode).toHaveBeenCalled();
    });

    it('keeps the server when delete is cancelled', async () => {
        await component.addConnection('ur');
        const connection = component.applicationNode.connections[0];
        openConfirmCancelDialog.and.resolveTo({ reason: 'CANCELLED' });

        await component.deleteConnection(connection.id);

        expect(openConfirmCancelDialog).toHaveBeenCalledWith(
            'presenter.rest-api.deleteServer.title',
            'presenter.rest-api.deleteServer.text',
            'warning',
            'presenter.rest-api.deleteServer.confirm',
            undefined,
            'presenter.rest-api.deleteServer.cancel',
        );
        expect(component.applicationNode.connections).toEqual([connection]);
        expect(updateNode).toHaveBeenCalledTimes(1);
    });

    it('keeps the connection when the backend cannot be reached', async () => {
        fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));

        await component.addConnection('other');

        expect(component.applicationNode.connections.length).toBe(1);
        expect(updateNode).toHaveBeenCalled();
    });

    function buttonBox(testId: string): DOMRect {
        return fixture.nativeElement.querySelector(`[data-testid="${testId}"]`).getBoundingClientRect();
    }

    function fieldLabels(): string[] {
        return Array.from(fixture.nativeElement.querySelectorAll('ur-dropdown, ur-input')).map(
            (element: Element & { label?: string }) => element.label ?? '',
        );
    }

    function registerCount(): number {
        return fetchSpy.calls.all().filter((call) => String(call.args[1]?.body ?? '').includes('register_connections')).length;
    }
});

function xmlString(value: string): string {
    return `<methodResponse><params><param><value><string>${value}</string></value></param></params></methodResponse>`;
}
