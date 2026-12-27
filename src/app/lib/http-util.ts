// http-util.ts: the three small things every module with its own addresses needs. One copy, so a fix reaches all of them.
//
//   readBody(req, limit) → the JSON body as an object · {} when empty · null when it is not JSON or larger than `limit` bytes
//   jsonTo(res)          → (code, object) => answer with JSON that no cache keeps
//   failed(json)          → for the .catch of a request: the error as an answer, so the page never waits for one that does not come
//   mail(x)              → an e-mail address the way the books store it: trimmed, lower case, never undefined

import type { Req, Res } from '../types/core.js';
const DEFAULT_LIMIT = 64 * 1024;

function readBody(req: Req, limit = DEFAULT_LIMIT) {
  return new Promise<any>((resolve) => {
    const chunks: any = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

const jsonTo = (res: Res, headers?: any) => (code: number, obj: any) => {
  res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers));
  res.end(JSON.stringify(obj));
};

const failed = (json: (code: number, obj: any) => void) => (e: any) => json((e && e.status) || 500, { error: String((e && e.message) || e) });

const mail = (x: string | null) => String(x || '').trim().toLowerCase();

export { readBody, jsonTo, failed, mail };
