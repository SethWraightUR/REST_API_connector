import { HttpMethod } from '../../../models/rest-connection';

/** Tag of the web component that PolyScope X renders inside the Configure dialog. */
export const CUSTOM_REQUEST_DIALOG_TAG = 'com-universal-robots-rest-api-connector-rest-api-custom-request-dialog';

/** The request a Custom command sends. Passed to the dialog, and returned from it when confirmed. */
export interface CustomRequestDialogModel {
    method: HttpMethod;
    path: string;
    body: string;
}
