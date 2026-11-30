import { SelectedType, TabInputValue, TabInputVariable } from '@universal-robots/ui-models';

/** Tag of the web component that PolyScope X renders inside the command fields dialog. */
export const COMMAND_FIELDS_DIALOG_TAG = 'com-universal-robots-rest-api-connector-rest-api-command-fields-dialog';

/** One text part of a command: a `{name}` in its path, or a key in its body. */
export interface CommandFieldsDialogField {
    key: string;
    label: string;
    /** Typed text, or the name of a string variable. */
    input: TabInputValue;
}

/** What the dialog is given, and what it returns when confirmed. */
export interface CommandFieldsDialogModel {
    pathFields: CommandFieldsDialogField[];
    bodyFields: CommandFieldsDialogField[];
    /** String variables a part may use. */
    variables: TabInputVariable[];
    disabledTabs: SelectedType[];
}
