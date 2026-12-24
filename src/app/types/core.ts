// The types the server's files share. Only types: nothing here is in the JavaScript that runs.
import type { IncomingMessage, ServerResponse } from 'node:http';

/** An object whose fields are not described yet: JSON of a book, a body, another service. Prefer a named type for new code. */
export type Dict<T = any> = Record<string, T>;

/** The person behind a request, as dixi-auth.js signed them. `email` is what every rule about access compares. */
export interface User { email: string; name?: string; sub?: string; ts?: number; via?: string }

export type Req = IncomingMessage;
export type Res = ServerResponse<IncomingMessage>;

/** Answer with JSON: (status, object). */
export type SendJson = (code: number, obj: unknown) => void;
/** Answer with text of any kind: (status, content type, body). */
export type Send = (code: number, type: string, body?: string | Buffer, headers?: Dict<string>) => void;

/** A function handed over by another module, not described yet. */
export type Fn = (...args: any[]) => any;
/** One tool of the /mcp address. `hidden`: it answers, but an AI does not see it in the list. */
export interface Tool { name: string; scope: 'read' | 'edit'; fn: Fn; title: string; description: string; hidden?: boolean; inputSchema: Dict; annotations: Dict }
