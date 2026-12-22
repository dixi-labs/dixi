// http-util.js: the three small things every module with its own addresses needs. One copy, so a fix reaches all of them.
//
//   readBody(req, limit) → the JSON body as an object · {} when empty · null when it is not JSON or larger than `limit` bytes
//   jsonTo(res)          → (code, object) => answer with JSON that no cache keeps
//   mail(x)              → an e-mail address the way the books store it: trimmed, lower case, never undefined
'use strict';

const DEFAULT_LIMIT = 64 * 1024;

function readBody(req, limit = DEFAULT_LIMIT) {
  return new Promise((resolve) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

const jsonTo = (res, headers) => (code, obj) => {
  res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers));
  res.end(JSON.stringify(obj));
};

const mail = (x) => String(x || '').trim().toLowerCase();

module.exports = { readBody, jsonTo, mail };
