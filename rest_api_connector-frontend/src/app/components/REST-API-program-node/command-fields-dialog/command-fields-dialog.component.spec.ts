import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { CommandFieldsDialogComponent } from './command-fields-dialog.component';
import { CommandFieldsDialogModel } from './command-fields-dialog.model';

describe('CommandFieldsDialogComponent', () => {
    let fixture: ComponentFixture<CommandFieldsDialogComponent>;
    let component: CommandFieldsDialogComponent;
    let output: CommandFieldsDialogModel[];
    let input: CommandFieldsDialogModel;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            declarations: [CommandFieldsDialogComponent],
            imports: [TranslateModule.forRoot()],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
        }).compileComponents();

        fixture = TestBed.createComponent(CommandFieldsDialogComponent);
        component = fixture.componentInstance;
        output = [];
        component.outputDataChange.subscribe((value) => output.push(value));
        input = {
            pathFields: [{ key: 'vendor_id', label: 'Vendor id', input: { selectedType: 'VALUE', value: 'a' } }],
            bodyFields: [
                { key: 'title', label: 'Title', input: { selectedType: 'VALUE', value: '' } },
                { key: 'message', label: 'Message', input: { selectedType: 'VALUE', value: '' } },
            ],
            variables: [],
            disabledTabs: ['EXPRESSION'],
        };
        component.inputData = input;
    });

    it('shows one field for every path and body part', () => {
        fixture.detectChanges();

        const element: HTMLElement = fixture.nativeElement;
        expect(element.querySelector('[data-testid="path-field-vendor_id"]')).not.toBeNull();
        expect(element.querySelector('[data-testid="body-field-title"]')).not.toBeNull();
        expect(element.querySelector('[data-testid="body-field-message"]')).not.toBeNull();
    });

    it('reports each edit without changing the data it was given', () => {
        fixture.detectChanges();

        component.setField(component.fields.bodyFields[1], { selectedType: 'VALUE', value: 'Ready' });

        expect(output.at(-1)?.bodyFields[1].input).toEqual({ selectedType: 'VALUE', value: 'Ready' });
        expect(output.at(-1)?.bodyFields[0].input).toEqual({ selectedType: 'VALUE', value: '' });
        expect(input.bodyFields[1].input).toEqual({ selectedType: 'VALUE', value: '' });
    });
});
