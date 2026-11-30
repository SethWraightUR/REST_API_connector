import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { UIAngularComponentsModule } from '@universal-robots/ui-angular-components';
import { RobotSettings, SidebarPresenterAPI } from '@universal-robots/contribution-api';
import { createConnection } from '../../models/connection-catalog';
import { RestConnection } from '../../models/rest-connection';
import { RestApiApplicationNodeNode } from '../REST-API-application-node/REST-API-application-node.node';
import { RestApiSidebarComponent } from './REST-API-sidebar.component';
import { resetSidebarSession } from './REST-API-sidebar.session';

describe('RestApiSidebarComponent dropdown click', () => {
    let fixture: ComponentFixture<RestApiSidebarComponent>;
    let component: RestApiSidebarComponent;
    let ur: RestConnection;
    let mir: RestConnection;
    let foreignPanels: HTMLElement;
    let ignoreOutside: (event: Event) => void;

    beforeEach(async () => {
        resetSidebarSession();
        ur = createConnection('ur', { id: 'ur-1', name: 'Robot', host: '10.0.0.8' });
        mir = createConnection('mir', { id: 'mir-1', name: 'Cart', host: '10.1.0.4' });
        const applicationNode: RestApiApplicationNodeNode = {
            type: 'com-universal-robots-rest-api-connector-rest-api-application-node',
            version: '1.0.0',
            connections: [ur, mir],
        };

        await TestBed.configureTestingModule({
            declarations: [RestApiSidebarComponent],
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
                                    'presenter.rest-api.program.selectServer': 'Select server',
                                    'presenter.rest-api.program.selectCommand': 'Select command',
                                    'presenter.rest-api.program.custom': 'Custom',
                                    'presenter.rest-api.sidebar.send': 'Send',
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

        fixture = TestBed.createComponent(RestApiSidebarComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('presenterAPI', {
            applicationService: { getApplicationNode: () => Promise.resolve(applicationNode) },
            getContainerContributionURL: () => 'gateway/xmlrpc',
        } as unknown as SidebarPresenterAPI);
        fixture.componentRef.setInput('robotSettings', { language: 'en' } as RobotSettings);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        // The pendant treats a press outside the sidebar element as none of the sidebar's business.
        const host = fixture.nativeElement as HTMLElement;
        ignoreOutside = (event: Event) => {
            const target = event.target;
            if (target instanceof Node && !host.contains(target)) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        document.addEventListener('pointerdown', ignoreOutside, true);
        document.addEventListener('mousedown', ignoreOutside, true);
        document.addEventListener('click', ignoreOutside, true);
    });

    afterEach(() => {
        document.removeEventListener('pointerdown', ignoreOutside, true);
        document.removeEventListener('mousedown', ignoreOutside, true);
        document.removeEventListener('click', ignoreOutside, true);
        foreignPanels.remove();
        fixture.destroy();
    });

    it('selects the server that was clicked', async () => {
        const serverDropdown = fixture.nativeElement.querySelector('[data-testid="server-dropdown"]') as HTMLElement;
        const opener = serverDropdown.querySelector('.ng-value-container') as HTMLElement;
        await userPress(opener);
        fixture.detectChanges();
        await fixture.whenStable();

        const options = Array.from(document.querySelectorAll('.ng-option')) as HTMLElement[];
        const cart = options.find((option) => option.textContent?.includes('Cart'));
        expect(cart?.textContent).toContain('Cart');
        expect(fixture.nativeElement.contains(cart as Node)).withContext('open menu stays inside the sidebar').toBeTrue();
        const point = centerOf(cart as HTMLElement);
        // A host check between pointerdown and click must not drop the row under the pointer.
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

        expect(component.connectionId).toBe(mir.id);
        expect(serverDropdown.querySelector('.ur-dropdown-value')?.textContent?.trim()).toBe('Cart');
    });
});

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

/** One browser task per event, so change detection runs between pointerdown and click. */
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
