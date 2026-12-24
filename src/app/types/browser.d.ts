// What the type check of the browser code (`npm run typecheck`) cannot see for itself. Read only by the check: nothing here runs.
// The pages find elements by id or by data-… attribute, so which kind of element comes back is not known to the check: the
// fields below may be read on any element.
/** Rows, answers of the server and tables by key: any name may be asked for. */
type Dict = Record<string, any>;
interface Window { [name: string]: any }
interface EventTarget { closest?: any; id?: any; dataset?: any; value?: any; textContent?: any; disabled?: any; checked?: any; files?: any; hasAttribute?: any; parentElement?: any; tagName?: any; matches?: any; classList?: any }
interface Element { value: any; type: any; hidden: any; focus: any; dataset: any; selectionStart: any; selectionEnd: any; setSelectionRange: any; checked: any; open: any; href: any; showModal: any; close: any; disabled: any }
interface ParentNode { classList: any }
// Dixi's own marks: rows kept on a dialog (Explore), a click already handled.
interface HTMLDivElement { _rows?: any; _cols?: any }
interface Event { _xc?: any; rlsSeen?: any }
// Put into the page by the server: tz.js, runtimes.js, datasets-formfill.client.js, datasets-prep.client.js.
declare function dixiOff(ms: number, tz?: string): number;
declare function dixiDur(seconds: any): string;
declare const DixiForm: any;
declare const DixiPrep: any;
