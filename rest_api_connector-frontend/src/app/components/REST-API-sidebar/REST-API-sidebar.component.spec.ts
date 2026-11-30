import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject, Observable, of } from 'rxjs';
import { RobotSettings, SidebarPresenterAPI } from '@universal-robots/contribution-api';
import { RestXmlRpcClient } from '../../backend/xmlrpc-client';
import { createConnection, createUserCommand } from '../../models/connection-catalog';
import { fingerprintConnections } from '../../models/fingerprint';
import { RestCommand, RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import { CUSTOM_COMMAND_ID } from '../REST-API-program-node/REST-API-program-node.node';
import { RestApiSidebarComponent } from './REST-API-sidebar.component';
import { formatSidebarTimestamp, resetSidebarSession } from './REST-API-sidebar.session';

describe('formatSidebarTimestamp', () => {
    it('keeps local time to the second', () => {
        expect(formatSidebarTimestamp(new Date(2026, 10, 20, 17, 4, 5, 987))).toBe('2026-11-20 17:04:05');
        expect(formatSidebarTimestamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04:05');
    });
});

describe('RestApiSidebarComponent', () => {
    let fixture: ComponentFixture<RestApiSidebarComponent>;
    let component: RestApiSidebarComponent;
    let ur: RestConnection;
    let mir: RestConnection;
    let play: RestCommand;
    let loadProgram: RestCommand;
    let enqueue: RestCommand;
    let applicationNode: RestApiApplicationNodeNode;
    let getApplicationNode: jasmine.Spy;
    let updateNode: jasmine.Spy;
    let createVariable: jasmine.Spy;
    let renameVariable: jasmine.Spy;
    let calls: Array<{ method: string; params: string[] }>;
    let replies: string[];

    beforeEach(async () => {
        resetSidebarSession();
        ur = createConnection('ur', { id: 'ur-1', name: 'Robot', host: '10.0.0.8' });
        ur.auth = { type: 'bearer', token: 's3cret-token' };
        play = command(ur, 'play');
        loadProgram = command(ur, 'loadProgram');
        play.enabled = true;
        loadProgram.enabled = true;

        mir = createConnection('mir', { id: 'mir-1', name: 'Cart', host: '10.1.0.4' });
        mir.auth = { type: 'basic', username: 'operator', password: 's3cret-password' };
        enqueue = command(mir, 'enqueueMission');
        enqueue.enabled = true;
        command(mir, 'status').enabled = true;

        applicationNode = {
            type: 'com-universal-robots-rest-api-connector-rest-api-application-node',
            version: '1.0.0',
            connections: [ur, mir],
        };
        calls = [];
        replies = [];
        getApplicationNode = jasmine.createSpy('getApplicationNode').and.resolveTo(applicationNode);
        updateNode = jasmine.createSpy('updateNode').and.resolveTo(undefined);
        createVariable = jasmine.createSpy('createVariable').and.resolveTo(undefined);
        renameVariable = jasmine.createSpy('renameVariable').and.resolveTo(undefined);
        spyOn(RestXmlRpcClient.prototype, 'call').and.callFake(async (method: string, ...params: string[]) => {
            calls.push({ method, params });
            const reply = replies.shift();
            return reply ?? result(200, 'ok', '');
        });

        await TestBed.configureTestingModule({
            declarations: [RestApiSidebarComponent],
            imports: [TranslateModule.forRoot({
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

        fixture = TestBed.createComponent(RestApiSidebarComponent);
        component = fixture.componentInstance;
    });

    it('creates the component', async () => {
        await open();
        expect(component).toBeTruthy();
    });

    it('lists enabled commands and Custom, and hides a turned-off command', async () => {
        await open();
        component.selectServer({ value: ur.id });
        fixture.detectChanges();

        expect(getApplicationNode).toHaveBeenCalledWith('com-universal-robots-rest-api-connector-rest-api-application-node');
        expect(component.serverOptions.map((option) => option.label)).toEqual(['Robot', 'Cart']);
        expect(component.commandOptions.map((option) => option.value)).toEqual([play.id, loadProgram.id, '__custom__']);
        expect(component.commandOptions.at(-1)?.label).toBe('presenter.rest-api.program.custom');
        expect(fixture.nativeElement.querySelector('[data-testid="path-input"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field"]')).toBeNull();
        expect(component.canSend).toBeFalse();
        expect((sendButton() as unknown as { disabled: boolean }).disabled).toBeTrue();
    });

    it('shows the body for load program, asks for a mission to enqueue, and shows method plus path for Custom', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: loadProgram.id });
        fixture.detectChanges();

        expect(component.showCustomFields).toBeFalse();
        expect(component.showBodyField).toBeFalse();
        expect(component.bodyFields.map((field) => field.key)).toEqual(['name']);
        expect(component.body).toBe('{"name":""}');
        expect(component.canSend).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field-name"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-input"]')).toBeNull();

        component.selectServer({ value: mir.id });
        expect(component.commandId).toBeNull();
        expect(component.canSend).toBeFalse();

        component.selectCommand({ value: enqueue.id });
        fixture.detectChanges();
        expect(component.showBodyField).toBeFalse();
        expect(component.showMissionField).toBeTrue();
        expect(component.body).toBe('');
        expect(component.canSend).toBeFalse();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="mission-field"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="method-dropdown"]')).toBeNull();
        component.setMission('42');
        expect(component.missionId).toBe('42');
        expect(component.canSend).toBeTrue();
        expect(enqueue.body).toBe('{"mission_id":""}');

        component.selectCommand({ value: '__custom__' });
        fixture.detectChanges();
        expect(component.commandId).toBe(CUSTOM_COMMAND_ID);
        expect(component.showCustomFields).toBeTrue();
        expect(component.canSend).toBeFalse();
        expect(fixture.nativeElement.querySelector('[data-testid="method-dropdown"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-input"]')).not.toBeNull();

        component.setMethod('POST');
        component.setPath('/hook');
        fixture.detectChanges();
        expect(component.canSend).toBeTrue();
    });

    it('sends is licensed with the vendor id and product code in the path', async () => {
        const licensed = command(ur, 'isLicensed');
        licensed.enabled = true;
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: licensed.id });
        fixture.detectChanges();

        expect(component.pathFields.map((field) => field.key)).toEqual(['vendor_id', 'product_code']);
        expect(fixture.nativeElement.querySelector('[data-testid="path-field-vendor_id"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-field-product_code"]')).not.toBeNull();
        expect(component.canSend).toBeFalse();

        component.setPathField(component.pathFields[0], { selectedType: 'VALUE', value: 'com.example' });
        expect(component.canSend).toBeFalse();
        component.setPathField(component.pathFields[1], { selectedType: 'VALUE', value: 'widget' });
        expect(component.canSend).toBeTrue();
        replies.push(result(200, 'true', ''));

        await component.send();

        expect(calls[0].params.slice(0, 5)).toEqual([
            ur.id,
            licensed.id,
            '',
            '/license/v1/license/com.example/widget',
            '',
        ]);
        expect(licensed.path).toBe('/license/v1/license/{vendor_id}/{product_code}');
    });

    it('sends a saved command and shows the response without saving the typed body', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: loadProgram.id });
        component.setBodyField(component.bodyFields[0], { selectedType: 'VALUE', value: 'demo.urp' });
        const sent = 'PUT http://10.0.0.8:80/universal-robots/robot-api/program/v1/loaded\nContent-Type: application/json\n\n{"name":"demo.urp"}';
        replies.push(result(200, 'loaded', '', sent));

        await component.send();
        fixture.detectChanges();

        expect(calls.map((call) => call.method)).toEqual(['request']);
        expect(calls[0].params).toEqual([ur.id, loadProgram.id, '', '', '{"name":"demo.urp"}', '1']);
        expect(calls[0].params.join(' ')).not.toContain('s3cret-token');
        expect(loadProgram.body).toBe('{"name":""}');
        expect(ur.auth).toEqual({ type: 'bearer', token: 's3cret-token' });
        expect(fixture.nativeElement.querySelector('[data-testid="sent"]').textContent).toContain(sent);
        expect(fixture.nativeElement.querySelector('[data-testid="sent"]').textContent).not.toContain('s3cret-token');
        expect(fixture.nativeElement.querySelector('[data-testid="response"]').textContent).toContain('status: 200');
        expect(fixture.nativeElement.querySelector('[data-testid="response"]').textContent).toContain('loaded');
        expect(fixture.nativeElement.querySelector('[data-testid="response"]').textContent).not.toContain('PUT http');
        expect(updateNode).not.toHaveBeenCalled();
        expect(createVariable).not.toHaveBeenCalled();
        expect(renameVariable).not.toHaveBeenCalled();
    });

    it('sends a custom request from component state and does not store it', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: '__custom__' });
        component.setMethod('PUT');
        component.setPath('/hook');
        component.setBody('{"a":1}');

        await component.send();

        expect(calls[0].params).toEqual([ur.id, '', 'PUT', '/hook', '{"a":1}', '1']);
        expect(calls[0].params.join(' ')).not.toContain('s3cret-token');
        expect(ur.commands.some((item) => item.path === '/hook')).toBeFalse();
        expect(updateNode).not.toHaveBeenCalled();
        expect(createVariable).not.toHaveBeenCalled();
    });

    it('shows no body field for a user-written command and sends the body saved in the application node', async () => {
        const other = createConnection('other', { id: 'other-1', name: 'Hook' });
        const ping = createUserCommand({ id: 'ping', name: 'Ping', method: 'GET', path: '/ping', body: 'saved-body' });
        other.commands = [ping];
        applicationNode.connections = [other];
        await open();
        component.selectServer({ value: other.id });
        component.selectCommand({ value: ping.id });
        fixture.detectChanges();

        expect(component.showBodyField).toBeFalse();
        expect(component.bodyFields).toEqual([]);
        expect(component.showCustomFields).toBeFalse();
        expect(fixture.nativeElement.querySelector('[data-testid="body-field"]')).toBeNull();
        await component.send();

        expect(calls[0].params).toEqual([other.id, ping.id, '', '', '', '1']);
        expect(ping.body).toBe('saved-body');
    });

    it('sends the current value of the application variable that is a user-written command body', async () => {
        const values = new BehaviorSubject<Record<string, unknown>>({});
        const other = createConnection('other', { id: 'other-1', name: 'Hook' });
        const ping = createUserCommand({ id: 'ping', name: 'Ping', method: 'POST', path: '/ping' });
        ping.bodyVariable = 'payload';
        other.commands = [ping];
        applicationNode.connections = [other];
        await open({ applicationVariables: () => values });
        component.selectServer({ value: other.id });
        component.selectCommand({ value: ping.id });
        fixture.detectChanges();

        expect(component.bodyFields).toEqual([]);
        expect(component.canSend).toBeFalse();

        values.next({ payload: { variable: { name: 'payload', valueType: 'string' }, value: '{"a":1}' } });
        fixture.detectChanges();
        expect(component.canSend).toBeTrue();
        await component.send();

        expect(calls[0].params).toEqual([other.id, ping.id, '', '', '{"a":1}', '1']);
    });

    it('registers once and retries when the backend does not know the connection', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        replies.push(
            result(0, '', 'Unknown connection'),
            '',
            fingerprintConnections(applicationNode.connections),
            result(200, 'ready', ''),
        );

        await component.send();
        fixture.detectChanges();

        expect(calls.map((call) => call.method)).toEqual([
            'request',
            'connections_fingerprint',
            'register_connections',
            'request',
        ]);
        expect(calls[0].params.join(' ')).not.toContain('s3cret-token');
        expect(calls[2].params[0]).toContain('s3cret-token');
        expect(calls[3].params).toEqual(calls[0].params);
        expect(component.responseText).toContain('ready');
        expect(updateNode).not.toHaveBeenCalled();
    });

    it('keeps the saved servers when a refresh fails and still sends the selected command', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        getApplicationNode.and.rejectWith(new Error('unavailable'));

        await component.send();
        fixture.detectChanges();

        expect(component.serverOptions.map((option) => option.label)).toEqual(['Robot', 'Cart']);
        expect(calls.map((call) => call.method)).toEqual(['request']);
        expect(calls[0].params[0]).toBe(ur.id);
        expect(calls[0].params[1]).toBe(play.id);
    });

    it('keeps the last server, command, body, and reply when the sidebar is opened again', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: loadProgram.id });
        component.setBodyField(component.bodyFields[0], { selectedType: 'VALUE', value: 'demo.urp' });
        const sent = 'PUT http://10.0.0.8/loaded';
        replies.push(result(200, 'loaded', '', sent));
        await component.send();
        fixture.detectChanges();

        await reopen();

        expect(component.connectionId).toBe(ur.id);
        expect(component.commandId).toBe(loadProgram.id);
        expect(component.body).toBe('{"name":"demo.urp"}');
        expect(component.sentText).toBe(sent);
        expect(component.responseText).toContain('status: 200');
        expect(component.responseText).toContain('loaded');
        expect(component.canSend).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="sent"]').textContent).toContain(sent);
        expect(fixture.nativeElement.querySelector('[data-testid="response"]').textContent).toContain('loaded');
        expect(updateNode).not.toHaveBeenCalled();
        expect(createVariable).not.toHaveBeenCalled();
    });

    it('keeps a custom method, path, and body when the sidebar is opened again', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: '__custom__' });
        component.setMethod('PUT');
        component.setPath('/hook');
        component.setBody('{"a":1}');

        await reopen();

        expect(component.connectionId).toBe(ur.id);
        expect(component.commandId).toBe(CUSTOM_COMMAND_ID);
        expect(component.method).toBe('PUT');
        expect(component.path).toBe('/hook');
        expect(component.body).toBe('{"a":1}');
        expect(component.showCustomFields).toBeTrue();
        expect(component.canSend).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="method-dropdown"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-testid="path-input"]')).not.toBeNull();
        expect(updateNode).not.toHaveBeenCalled();
    });

    it('keeps the mission typed for enqueue when the sidebar is opened again', async () => {
        await open();
        component.selectServer({ value: mir.id });
        component.selectCommand({ value: enqueue.id });
        component.setMission('42');

        await reopen();

        expect(component.connectionId).toBe(mir.id);
        expect(component.commandId).toBe(enqueue.id);
        expect(component.missionId).toBe('42');
        expect(component.showMissionField).toBeTrue();
        expect(component.canSend).toBeTrue();
        expect(fixture.nativeElement.querySelector('[data-testid="mission-field"]')).not.toBeNull();
    });

    it('keeps a reply that arrives after the sidebar is closed', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        let finish: (value: string) => void = () => undefined;
        (RestXmlRpcClient.prototype.call as jasmine.Spy).and.returnValue(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        const pending = component.send();
        fixture.destroy();
        finish(result(200, 'later', '', 'GET /play'));
        await pending;

        await reopen();

        expect(component.connectionId).toBe(ur.id);
        expect(component.commandId).toBe(play.id);
        expect(component.sentText).toBe('GET /play');
        expect(component.responseText).toContain('later');
    });

    it('does not let a late reply overwrite a sidebar that is already open again', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        let finish: (value: string) => void = () => undefined;
        (RestXmlRpcClient.prototype.call as jasmine.Spy).and.returnValue(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        const pending = component.send();
        fixture.destroy();
        fixture = TestBed.createComponent(RestApiSidebarComponent);
        component = fixture.componentInstance;
        component.selectServer({ value: mir.id });
        finish(result(200, 'later', '', 'GET /play'));
        await pending;
        await open();

        expect(component.connectionId).toBe(mir.id);
        expect(component.sentText).toBe('');
        expect(component.responseText).toBe('');
    });

    it('clears a remembered server that is no longer saved', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        replies.push(result(200, 'ready', '', 'GET /play'));
        await component.send();

        applicationNode.connections = [mir];
        await reopen();

        expect(component.connectionId).toBe('');
        expect(component.commandId).toBeNull();
        expect(component.log.length).toBe(1);
        expect(fixture.nativeElement.querySelector('[data-testid="sent"]').textContent).toContain('GET /play');
        expect(fixture.nativeElement.querySelector('[data-testid="response"]').textContent).toContain('ready');
    });

    it('keeps the command dropdown disabled until a server is selected', async () => {
        await open();
        const dropdown = () => fixture.nativeElement.querySelector('[data-testid="command-dropdown"]') as unknown as { disabled: boolean };
        expect(dropdown().disabled).toBeTrue();

        component.selectServer({ value: ur.id });
        fixture.detectChanges();
        expect(dropdown().disabled).toBeFalse();
    });

    it('drops a command from the open sidebar as soon as it is turned off in the application node', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        expect(component.commandOptions.map((option) => option.value)).toContain(play.id);

        play.enabled = false;
        await new Promise((resolve) => setTimeout(resolve, 800));

        expect(component.commandOptions.map((option) => option.value)).toEqual([loadProgram.id, '__custom__']);
        expect(component.commandId).toBeNull();
    });

    it('lists every exchange with the newest first and scrolls that pane to the top', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        replies.push(result(200, 'first-body', '', 'GET /first'));
        await component.send();
        fixture.detectChanges();

        const pane = fixture.nativeElement.querySelector('[data-testid="log"]') as HTMLElement;
        pane.style.maxHeight = '1px';
        pane.scrollTop = pane.scrollHeight;
        expect(pane.scrollTop).withContext('log can scroll').toBeGreaterThan(0);

        replies.push(result(200, 'second-body', '', 'GET /second'));
        await component.send();

        const entries = fixture.nativeElement.querySelectorAll('[data-testid="log-entry"]');
        expect(entries.length).toBe(2);
        expect(entries[0].textContent).toContain('GET /second');
        expect(entries[0].textContent).toContain('second-body');
        expect(entries[1].textContent).toContain('GET /first');
        expect(entries[1].textContent).toContain('first-body');
        expect(pane.scrollTop).toBe(0);

        await reopen();
        const restored = fixture.nativeElement.querySelectorAll('[data-testid="log-entry"]');
        expect(restored.length).toBe(2);
        expect(restored[0].textContent).toContain('GET /second');
        expect(restored[1].textContent).toContain('GET /first');
        expect(updateNode).not.toHaveBeenCalled();
    });

    it('fills the sidebar and scrolls the log only after it reaches the bottom', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        replies.push(result(200, 'short', '', 'GET /short'));
        await component.send();

        const host = fixture.nativeElement as HTMLElement;
        const parent = host.parentElement as HTMLElement;
        parent.style.display = 'flex';
        parent.style.flexDirection = 'column';
        parent.style.height = '420px';
        parent.style.width = '277px';
        fixture.detectChanges();

        const log = host.querySelector('[data-testid="log"]') as HTMLElement;
        expect(host.getBoundingClientRect().height).toBeGreaterThan(400);
        expect(log.scrollHeight).toBeLessThanOrEqual(log.clientHeight + 1);

        for (let index = 0; index < 6; index += 1) {
            replies.push(result(200, 'x'.repeat(500), '', `GET /n${index}`));
            await component.send();
        }

        const filled = host.querySelector('[data-testid="log"]') as HTMLElement;
        const hostBox = host.getBoundingClientRect();
        const logBox = filled.getBoundingClientRect();
        expect(filled.scrollHeight).toBeGreaterThan(filled.clientHeight);
        expect(hostBox.height).toBeLessThan(430);
        expect(hostBox.bottom - logBox.bottom).toBeLessThan(32);
    });

    it('shows when each exchange was sent, to the second, and keeps that time', async () => {
        await open();
        component.selectServer({ value: ur.id });
        component.selectCommand({ value: play.id });
        replies.push(result(200, 'ready', '', 'GET /play'));

        await component.send();
        fixture.detectChanges();

        const sentAt = component.log[0].sentAt;
        expect(sentAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        expect(fixture.nativeElement.querySelector('[data-testid="log-time"]').textContent?.trim()).toBe(sentAt);

        await reopen();
        expect(component.log[0].sentAt).toBe(sentAt);
        expect(fixture.nativeElement.querySelector('[data-testid="log-time"]').textContent?.trim()).toBe(sentAt);
    });

    it('does not send before a command is chosen', async () => {
        await open();
        component.selectServer({ value: ur.id });

        await component.send();

        expect(calls.length).toBe(0);
        expect(updateNode).not.toHaveBeenCalled();
        expect(createVariable).not.toHaveBeenCalled();
    });

    async function reopen(): Promise<void> {
        if (!fixture.componentRef.hostView.destroyed) {
            fixture.destroy();
        }
        fixture = TestBed.createComponent(RestApiSidebarComponent);
        component = fixture.componentInstance;
        await open();
    }

    async function open(applicationVariablesService?: unknown): Promise<void> {
        fixture.componentRef.setInput('presenterAPI', {
            applicationService: { getApplicationNode },
            getContainerContributionURL: () => 'gateway/com.universal-robots/rest_api_connector/rest_api_connector-backend/xmlrpc',
            applicationNodeService: { updateNode },
            variableService: { createVariable, renameVariable },
            ...(applicationVariablesService ? { applicationVariablesService } : {}),
        } as unknown as SidebarPresenterAPI);
        fixture.componentRef.setInput('robotSettings', { language: 'en' } as RobotSettings);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function sendButton(): HTMLElement {
        return fixture.nativeElement.querySelector('[data-testid="send-button"]') as HTMLElement;
    }
});

function result(status: number, body: string, error: string, sent = ''): string {
    const payload: { status: number; body: string; error: string; sent?: string } = { status, body, error };
    if (sent) {
        payload.sent = sent;
    }
    return JSON.stringify(payload);
}

function command(connection: RestConnection, presetKey: string): RestCommand {
    const found = connection.commands.find((item) => item.presetKey === presetKey);
    if (!found) {
        throw new Error(`missing ${presetKey}`);
    }
    return found;
}
