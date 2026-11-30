import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { WebComponentDialogComponent } from '@universal-robots/contribution-api/angular';
import { HttpMethod } from '../../../models/rest-connection';
import { claimPageDropdownPanel } from '../../dropdown-panel';
import { HTTP_METHODS, isHttpMethod } from '../REST-API-program-node.logic';
import { CustomRequestDialogModel } from './custom-request-dialog.model';

/**
 * The method, path, and body of a Custom command.
 * PolyScope X owns the Confirm and Cancel buttons. The edited request is only returned on Confirm.
 */
@Component({
    templateUrl: './custom-request-dialog.component.html',
    styleUrls: ['./custom-request-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class CustomRequestDialogComponent implements WebComponentDialogComponent<CustomRequestDialogModel, CustomRequestDialogModel>, OnInit, OnDestroy {
    @Input() inputData!: CustomRequestDialogModel;
    @Output() outputDataChange = new EventEmitter<CustomRequestDialogModel>();
    @Output() canSave = new EventEmitter<boolean>();

    readonly httpMethods: readonly HttpMethod[] = HTTP_METHODS;

    /** A copy, so cancelling the dialog leaves the node untouched. */
    request: CustomRequestDialogModel = { method: 'GET', path: '', body: '' };

    protected readonly translateService = inject(TranslateService);
    private readonly cd = inject(ChangeDetectorRef);
    private readonly elementRef = inject(ElementRef<HTMLElement>);
    private readonly claimPageDropdownPanel = claimPageDropdownPanel(() => this.elementRef.nativeElement);

    constructor() {
        document.addEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    ngOnInit(): void {
        this.request = {
            method: isHttpMethod(this.inputData?.method) ? this.inputData.method : 'GET',
            path: this.inputData?.path ?? '',
            body: this.inputData?.body ?? '',
        };
        this.publish();
    }

    ngOnDestroy(): void {
        document.removeEventListener('pointerdown', this.claimPageDropdownPanel, true);
    }

    setMethod(event: unknown): void {
        const method = typeof event === 'string' ? event : (event as { value?: unknown } | null)?.value;
        if (isHttpMethod(method)) {
            this.request = { ...this.request, method };
            this.publish();
        }
    }

    setPath(value: string | number): void {
        this.request = { ...this.request, path: String(value) };
        this.publish();
    }

    setBody(value: string | number): void {
        this.request = { ...this.request, body: String(value) };
        this.publish();
    }

    /** Report the edit. A request without a path is not valid, so Confirm stays disabled until one is typed. */
    private publish(): void {
        this.outputDataChange.emit({ ...this.request });
        this.canSave.emit(this.request.path.trim().length > 0);
        this.cd.markForCheck();
    }
}
