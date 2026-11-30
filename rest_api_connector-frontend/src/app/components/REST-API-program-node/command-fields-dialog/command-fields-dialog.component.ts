import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { WebComponentDialogComponent } from '@universal-robots/contribution-api/angular';
import { TabInputValue } from '@universal-robots/ui-models';
import { claimPageDropdownPanel } from '../../dropdown-panel';
import { CommandFieldsDialogField, CommandFieldsDialogModel } from './command-fields-dialog.model';

/**
 * Every path and body part of a command, one field each.
 * PolyScope X owns the Confirm and Cancel buttons. The edited parts are only returned on Confirm.
 */
@Component({
    templateUrl: './command-fields-dialog.component.html',
    styleUrls: ['./command-fields-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class CommandFieldsDialogComponent implements WebComponentDialogComponent<CommandFieldsDialogModel, CommandFieldsDialogModel>, OnInit, OnDestroy {
    @Input() inputData!: CommandFieldsDialogModel;
    @Output() outputDataChange = new EventEmitter<CommandFieldsDialogModel>();
    @Output() canSave = new EventEmitter<boolean>();

    /** A copy, so cancelling the dialog leaves the node untouched. */
    fields: CommandFieldsDialogModel = { pathFields: [], bodyFields: [], variables: [], disabledTabs: [] };

    private readonly cd = inject(ChangeDetectorRef);
    private readonly elementRef = inject(ElementRef<HTMLElement>);
    private readonly claimPageDropdownPanel = claimPageDropdownPanel(() => this.elementRef.nativeElement);

    constructor() {
        document.addEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    ngOnInit(): void {
        this.fields = {
            ...this.inputData,
            pathFields: (this.inputData?.pathFields ?? []).map((field) => ({ ...field })),
            bodyFields: (this.inputData?.bodyFields ?? []).map((field) => ({ ...field })),
        };
        this.publish();
    }

    ngOnDestroy(): void {
        document.removeEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    /** Keep what was typed or chosen for one part. */
    setField(field: CommandFieldsDialogField, input: TabInputValue): void {
        field.input = input;
        this.publish();
    }

    private publish(): void {
        this.outputDataChange.emit({
            ...this.fields,
            pathFields: this.fields.pathFields.map((field) => ({ ...field })),
            bodyFields: this.fields.bodyFields.map((field) => ({ ...field })),
        });
        this.canSave.emit(true);
        this.cd.markForCheck();
    }
}
