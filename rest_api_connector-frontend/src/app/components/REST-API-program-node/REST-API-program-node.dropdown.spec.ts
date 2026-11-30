import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { ProgramPresenterAPI, VariableDeclaration } from '@universal-robots/contribution-api';
import { UIAngularComponentsModule } from '@universal-robots/ui-angular-components';
import { createConnection } from '../../models/connection-catalog';
import { RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import { RestApiProgramNodeComponent } from './REST-API-program-node.component';
import { REST_API_PROGRAM_NODE_TYPE, RestApiProgramNodeNode } from './REST-API-program-node.node';

describe('RestApiProgramNodeComponent dropdown click', () => {
    let fixture: ComponentFixture<RestApiProgramNodeComponent>;
    let component: RestApiProgramNodeComponent;
    let ur: RestConnection;
    let mir: RestConnection;
    let foreignPanels: HTMLElement;

    beforeEach(async () => {
        ur = createConnection('ur', { id: 'ur-1', name: 'Robot', host: '10.0.0.8' });
        mir = createConnection('mir', { id: 'mir-1', name: 'Cart', host: '10.1.0.4' });
        const applicationNode: RestApiApplicationNodeNode = {
            type: 'com-universal-robots-rest-api-connector-rest-api-application-node',
            version: '1.0.0',
            connections: [ur, mir],
        };

        await TestBed.configureTestingModule({
            declarations: [RestApiProgramNodeComponent],
            imports: [
                UIAngularComponentsModule,
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useValue: {
                            getTranslation(): Observable<Record<string, string>> {
                                return of({
                                    'presenter.rest-api.program.server': 'Server',
                                    'presenter.rest-api.program.command': 'Command',
                                    'presenter.rest-api.program.variable': 'Variable',
                                    'presenter.rest-api.program.selectVariable': 'Select a variable',
                                    'presenter.rest-api.program.newVariable': 'New',
                                    'presenter.rest-api.program.renameVariable': 'Rename',
                                    'presenter.rest-api.program.selectServer': 'Select server',
                                    'presenter.rest-api.program.selectCommand': 'Select command',
                                    'presenter.rest-api.program.custom': 'Custom',
                                });
                            },
                        },
                    },
                }),
            ],
        }).compileComponents();

        foreignPanels = document.createElement('div');
        foreignPanels.className = 'ur-dropdown-panel-container';
        document.body.prepend(foreignPanels);

        fixture = TestBed.createComponent(RestApiProgramNodeComponent);
        component = fixture.componentInstance;
        component.presenterAPI = {
            applicationService: { getApplicationNode: () => Promise.resolve(applicationNode) },
            programNodeService: { updateNode: () => Promise.resolve() },
            variableService: {
                createVariable: () => Promise.resolve(declaration('response')),
                variables: () => of([]),
                getVariableDescription: () => Promise.resolve(undefined),
            },
        } as unknown as ProgramPresenterAPI;
        component.contributedNode = programNode();
        await component.ngOnChanges({
            presenterAPI: new SimpleChange(undefined, component.presenterAPI, true),
            contributedNode: new SimpleChange(undefined, component.contributedNode, true),
        });
        fixture.detectChanges();
    });

    afterEach(() => {
        foreignPanels.remove();
        fixture.destroy();
    });

    it('selects the server under the pointer', async () => {
        const serverDropdown = fixture.nativeElement.querySelector('[data-testid="server-dropdown"]') as HTMLElement;
        const opener = serverDropdown.querySelector('.ng-value-container') as HTMLElement;
        await userPress(opener);
        fixture.detectChanges();
        await fixture.whenStable();

        const options = Array.from(document.querySelectorAll('.ng-option')) as HTMLElement[];
        const cart = options.find((option) => option.textContent?.includes('Cart'));
        expect(cart?.textContent).toContain('Cart');
        expect((cart as HTMLElement).getBoundingClientRect().height).toBeGreaterThan(0);
        const point = centerOf(cart as HTMLElement);
        document.addEventListener(
            'pointerdown',
            () => {
                fixture.detectChanges();
            },
            { capture: true, once: true },
        );
        await userPressAt(point.x, point.y);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.contributedNode.parameters.connectionId).toBe(mir.id);
        expect(serverDropdown.querySelector('.ur-dropdown-value')?.textContent?.trim()).toBe('Cart');
    });

    it('opens the menu on the page when the sidebar panel is first', async () => {
        const sidebar = document.createElement('div');
        sidebar.style.overflow = 'hidden';
        sidebar.style.width = '0px';
        sidebar.style.height = '0px';
        const stolen = document.createElement('div');
        stolen.className = 'sidebar-dropdown-panels ur-dropdown-panel-container';
        sidebar.appendChild(stolen);
        document.body.prepend(sidebar);

        const serverDropdown = fixture.nativeElement.querySelector('[data-testid="server-dropdown"]') as HTMLElement;
        const opener = serverDropdown.querySelector('.ng-value-container') as HTMLElement;
        await userPress(opener);
        fixture.detectChanges();
        await fixture.whenStable();

        const options = Array.from(document.querySelectorAll('.ng-option')) as HTMLElement[];
        const cart = options.find((option) => option.textContent?.includes('Cart'));
        expect(cart).withContext('menu opened').toBeDefined();
        expect(stolen.contains(cart as Node)).withContext('menu stays out of the sidebar panel').toBeFalse();
        expect((cart as HTMLElement).getBoundingClientRect().height).toBeGreaterThan(0);
        sidebar.remove();
    });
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

function declaration(name: string): VariableDeclaration {
    return {
        id: 'var-1',
        name,
        valueType: 'string',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

function centerOf(element: HTMLElement): { x: number; y: number } {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

async function userPressAt(x: number, y: number): Promise<void> {
    const target = document.elementFromPoint(x, y) as HTMLElement | null;
    expect(target).withContext('element under the pointer').not.toBeNull();
    const init = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y };
    target?.dispatchEvent(new PointerEvent('pointerdown', init));
    await Promise.resolve();
    const next = (document.elementFromPoint(x, y) as HTMLElement | null) ?? target;
    next?.dispatchEvent(new MouseEvent('mousedown', init));
    await Promise.resolve();
    const up = (document.elementFromPoint(x, y) as HTMLElement | null) ?? next;
    up?.dispatchEvent(new PointerEvent('pointerup', init));
    up?.dispatchEvent(new MouseEvent('mouseup', init));
    up?.dispatchEvent(new MouseEvent('click', init));
    await Promise.resolve();
}

async function userPress(target: HTMLElement): Promise<void> {
    const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
    target.dispatchEvent(new PointerEvent('pointerdown', init));
    await Promise.resolve();
    target.dispatchEvent(new MouseEvent('mousedown', init));
    await Promise.resolve();
    target.dispatchEvent(new PointerEvent('pointerup', init));
    target.dispatchEvent(new MouseEvent('mouseup', init));
    target.dispatchEvent(new MouseEvent('click', init));
    await Promise.resolve();
}
