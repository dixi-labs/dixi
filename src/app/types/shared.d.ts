// What the check of the code that also runs in the browser (tsconfig.shared.json) cannot see for itself. That check knows a page and
// not Node: a file of query/ or viz/ that uses process or fs is reported there. Read only by the check: nothing here runs.
declare function require(file: string): any;             // build.mjs gives each file its own: only the other shared files
interface Window { [name: string]: any }
interface Error { user?: any }
type Buffer = never;
declare module 'node:http' { export type IncomingMessage = never; export type ServerResponse<T = any> = { never: T } }
