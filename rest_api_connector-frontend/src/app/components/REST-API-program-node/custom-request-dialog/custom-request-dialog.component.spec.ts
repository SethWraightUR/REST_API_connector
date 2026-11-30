import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { CustomRequestDialogComponent } from './custom-request-dialog.component';
import { CustomRequestDialogModel } from './custom-request-dialog.model';

describe('CustomRequestDialogComponent', () => {
    let fixture: ComponentFixture<CustomRequestDialogComponent>;
    let component: CustomRequestDialogComponent;
    let output: CustomRequestDialogModel[];
    let saveable: boolean[];

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            declarations: [CustomRequestDialogComponent],
            imports: [
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useValue: {
                            getTranslation(): Observable<Record<string, string>> {
                                return of({});
                            },
                        },
                    },
                }),
            ],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
        }).compileComponents();

        fixture = TestBed.createComponent(CustomRequestDialogComponent);
        component = fixture.componentInstance;
        output = [];
        saveable = [];
        component.outputDataChange.subscribe((value) => output.push(value));
        component.canSave.subscribe((value) => saveable.push(value));
    });

    it('shows the method, path, and body of the request', () => {
        component.inputData = { method: 'PUT', path: '/hook', body: '{"a":1}' };
        fixture.detectChanges();

        const element: HTMLElement = fixture.nativeElement;
        expect(element.querySelector('[data-testid="method-dropdown"]')).not.toBeNull();
        expect(element.querySelector('[data-testid="path-input"]')).not.toBeNull();
        expect(element.querySelector('[data-testid="body-field"]')).not.toBeNull();
        expect(output.at(-1)).toEqual({ method: 'PUT', path: '/hook', body: '{"a":1}' });
        expect(saveable.at(-1)).toBeTrue();
    });

    it('reports every edit without changing the data it was given', () => {
        const input: CustomRequestDialogModel = { method: 'GET', path: '/a', body: '' };
        component.inputData = input;
        fixture.detectChanges();

        component.setMethod({ value: 'POST' });
        component.setPath('/b');
        component.setBody('{"x":2}');

        expect(output.at(-1)).toEqual({ method: 'POST', path: '/b', body: '{"x":2}' });
        expect(input).toEqual({ method: 'GET', path: '/a', body: '' });
    });

    it('ignores an unknown method', () => {
        component.inputData = { method: 'GET', path: '/a', body: '' };
        fixture.detectChanges();

        component.setMethod({ value: 'TRACE' });

        expect(output.at(-1)?.method).toBe('GET');
    });

    it('cannot be saved without a path', () => {
        component.inputData = { method: 'GET', path: '', body: '' };
        fixture.detectChanges();
        expect(saveable.at(-1)).toBeFalse();

        component.setPath('   ');
        expect(saveable.at(-1)).toBeFalse();

        component.setPath('/ok');
        expect(saveable.at(-1)).toBeTrue();
    });
});
