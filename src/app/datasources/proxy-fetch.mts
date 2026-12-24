// proxy-fetch.mts — preloaded with `node --import` for a report package's .mjs queries.
// Some servers only reach the internet through a forward proxy in HTTPS_PROXY. Node's native fetch() does not
// go through a proxy on its own, so here globalThis.fetch is replaced with a minimal version that uses a CONNECT tunnel.
// No HTTPS_PROXY (local test run) → keep the native fetch, change nothing.
// Supports only what report code uses: method, headers (object), body (string | URLSearchParams),
// and returns { ok, status, headers.get(), json(), text() }.

import type { Dict } from '../types/core.js';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const IDLE_MS = 180000;

function tunnel(host: string) {
  return new Promise<any>((resolve, reject) => {
    const p = new URL(PROXY);
    const req = http.request({ host: p.hostname, port: p.port || 80, method: 'CONNECT', path: `${host}:443`, headers: { Host: `${host}:443` } });
    req.setTimeout(30000, () => req.destroy(new Error(`proxy CONNECT ${host}: timed out`)));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); return reject(new Error(`proxy CONNECT ${host}: ${res.statusCode}`)); }
      const s = tls.connect({ socket, servername: host });
      s.once('secureConnect', () => resolve(s));
      s.once('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function proxyFetch(input: any, init: Dict = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.protocol !== 'https:') throw new Error(`proxy-fetch only supports https: ${url.protocol}`);
  let body = init.body;
  const headers: Dict = {};
  for (const [k, v] of Object.entries<any>(init.headers || {})) headers[k] = v;
  if (body instanceof URLSearchParams) {
    body = body.toString();
    if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  if (body != null) headers['Content-Length'] = Buffer.byteLength(body);
  headers['Connection'] = 'close';   // one tunnel per call: no keep-alive, so the query process can exit on its own
  const socket = await tunnel(url.hostname);
  return new Promise<any>((resolve, reject) => {
    const req = https.request({
      host: url.hostname, port: 443, path: url.pathname + url.search, method: init.method || 'GET', headers,
      // Do NOT pass `agent`: Node 20 only uses createConnection when the request has no agent
      // (agent:false creates a new agent and skips createConnection → resolves DNS itself → breaks inside the sandbox).
      createConnection: () => socket, servername: url.hostname,
    }, (res) => {
      const chunks: any = [];
      res.on('data', c => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        socket.destroy();
        let buf: Buffer | null = Buffer.concat(chunks);
        chunks.length = 0;   // release the pieces right away: with result chunks of tens of MB, keeping both the pieces and the joined copy doubles memory
        // The body is read only ONCE (package code always calls exactly one of text()/json()); after reading, the Buffer is released so that
        // while JSON.parse runs only the string + result remain, with no binary copy lying around.
        const take = () => { if (buf === null) throw new TypeError('response body already read'); const s = buf.toString('utf8'); buf = null; return s; };
        resolve({
          ok: res.statusCode! >= 200 && res.statusCode! < 300,
          status: res.statusCode,
          headers: { get: (n: any) => res.headers[String(n).toLowerCase()] ?? null },
          text: async () => take(),
          json: async () => JSON.parse(take()),
        });
      });
    });
    req.setTimeout(IDLE_MS, () => req.destroy(new Error(`${url.hostname}: no data for ${IDLE_MS / 1000}s`)));
    req.on('error', (e) => { socket.destroy(); reject(e); });
    if (body != null) req.write(body);
    req.end();
  });
}

if (PROXY) globalThis.fetch = proxyFetch;
