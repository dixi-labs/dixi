// preload.mts — preloaded (`node --import`) into EVERY child process that runs report package code (queries + embedder).
// Does not modify the package author's code; it only adds 3 things at the runtime layer so heavy reports use less memory and can be measured:
//   1. fetch goes through the sandbox proxy (proxy-fetch.mjs).
//   2. Large result files (from 50,000 data rows) are written as COMPACT, STREAMED JSON instead of building an
//      indented string of several hundred MB in memory — see the "Writing large result files" block below. The JSON content is identical; readers
//      cannot tell the difference. Test runs / small files are unchanged. Disable: REPORT_STREAM_JSON=0 (and REPORT_COMPACT_JSON=0 to keep indentation).
//   3. Prints "[measure] …": how many rows each dataset has (to see which part makes a report heavy) and the process's peak memory.

import type { Dict } from './types/core.js';
import './datasources/proxy-fetch.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// The connection of somebody who is not an admin: no socket of this process may reach the network Dixi stands in.
if (process.env.DIXI_BLOCK_PRIVATE === '1') {
  let proxy: string[] = [];
  try { const p = new URL(process.env.HTTPS_PROXY || process.env.https_proxy || ''); proxy = [`${p.hostname}:${p.port || 80}`.toLowerCase()]; } catch { /* no proxy */ }
  createRequire(import.meta.url)('./lib/private-net.js').install(proxy);
}

// Outside the sandbox (no HTTPS_PROXY) Node's native fetch has no timeout: one result-chunk download whose network drops
// midway hangs the whole process forever (seen 17/11/2026 when measuring locally). Set a 5-minute limit on each call that has no
// signal; on timeout fetch throws and the package code's retry loop continues. Inside the sandbox, proxy-fetch has its own limit.
if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) {
  const nativeFetch = globalThis.fetch;
  const LIMIT_MS = Number(process.env.FETCH_TIMEOUT_MS || 300000);
  globalThis.fetch = (input, init = {}) => nativeFetch(input, init.signal ? init : { ...init, signal: AbortSignal.timeout(LIMIT_MS) });
}

const COMPACT = process.env.REPORT_COMPACT_JSON !== '0';
const BIG_ROWS = 50_000;
const nf = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Count the rows of arrays at the top 2 levels of the result object. Does not copy data or walk every row.
function profile(value: any) {
  const sets: any[] = [];
  const visit = (obj: Dict, prefix: string, depth: number) => {
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (Array.isArray(v)) {
        const first = v.length ? v[0] : null;
        const cols = first && typeof first === 'object' ? (Array.isArray(first) ? first.length : Object.keys(first).length) : 1;
        sets.push({ name: prefix + k, rows: v.length, cols });
      } else if (v && typeof v === 'object' && depth < 1) visit(v, `${prefix}${k}.`, depth + 1);
    }
  };
  if (Array.isArray(value)) sets.push({ name: '(root array)', rows: value.length, cols: 1 });
  else visit(value, '', 0);
  const total = sets.reduce((n, s) => n + s.rows, 0);
  return { sets, total };
}

// ── Writing large result files as a STREAM ───────────────────────────────────────────────────────────────
// Package code does `fs.writeFileSync(file, JSON.stringify(result, null, 2))`. With ~500,000 rows the JSON STRING alone is ~450 MB
// in memory (2 bytes/char because of Vietnamese text), plus ~230 MB for the UTF-8 copy at write time — more than the data itself.
// Here JSON.stringify returns a "deferred string" (LazyJson) holding a reference to the object; when it is passed to
// fs.writeFileSync it is written out in chunks of 2,000 rows, never building the big string. The file content is compact JSON, identical to
// JSON.stringify(result) (tested byte for byte). Every other use of the returned value (concatenation, printing, writeFile…)
// falls back to the full string as before. Only limitation: `.length` of the returned value is 0 (cannot be overridden on String);
// package code currently only passes it straight to fs.writeFileSync, so it has no effect. Disable entirely: REPORT_STREAM_JSON=0.
const STREAM = process.env.REPORT_STREAM_JSON !== '0';
const SLICE = 2000;
const _stringify = JSON.stringify;
const LAZY: any = Symbol('lazyJson');
const isPlain = (v: Dict) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.toJSON === 'function') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
class LazyJson extends String {
  constructor(value: any) { super(''); Object.defineProperty(this, LAZY, { value, enumerable: false }); }
  toString() { return _stringify((this as Dict)[LAZY]); }
  valueOf() { return _stringify((this as Dict)[LAZY]); }
  toJSON() { return _stringify((this as Dict)[LAZY]); }
  [Symbol.toPrimitive]() { return _stringify((this as Dict)[LAZY]); }
}

/** Write `value` to a file as compact JSON, chunk by chunk. Output = _stringify(value) byte for byte. */
export function writeJsonStream(file: any, value: any) {
  const fd = _openSync(file, 'w');
  try {
    let buf = '';
    const flush = () => { if (buf) { _writeSync(fd, buf, null, 'utf8'); buf = ''; } };
    const put = (str: string) => { buf += str; if (buf.length > 1 << 20) flush(); };
    const emit = (v: any, depth: number) => {
      if (Array.isArray(v) && v.length > SLICE) {
        put('[');
        for (let i = 0; i < v.length; i += SLICE) put((i ? ',' : '') + _stringify(v.slice(i, i + SLICE)).slice(1, -1));
        put(']');
      } else if (depth < 3 && isPlain(v)) {
        put('{');
        let first = true;
        for (const k of Object.keys(v)) {
          const x = v[k];
          if (x === undefined || typeof x === 'function' || typeof x === 'symbol') continue;   // JSON.stringify drops these keys
          put((first ? '' : ',') + _stringify(k) + ':');
          first = false;
          emit(x, depth + 1);
        }
        put('}');
      } else put(_stringify(v));
    };
    emit(value, 0);
    flush();
  } finally { _closeSync(fd); }
}

JSON.stringify = function patchedStringify(value: any, replacer?: any, space?: any): any {
  if (space && value && typeof value === 'object') {
    let p = null;
    try { p = profile(value); } catch { /* measuring is secondary; it must never break package code */ }
    if (p && p.total >= BIG_ROWS) {
      const top = p.sets.sort((a, b) => b.rows * b.cols - a.rows * a.cols).slice(0, 8);
      process.stdout.write(`[measure] data ${nf(p.total)} rows in ${p.sets.length} sets; largest: ${top.map(s => `${s.name} ${nf(s.rows)}×${s.cols}`).join(', ')}\n`);
      if (STREAM && !replacer && isPlain(value)) return new LazyJson(value);
      if (COMPACT) return _stringify(value, replacer);
    }
  }
  return _stringify(value, replacer, space);
};

// fs: a deferred string passed to writeFileSync is written as a stream; passed to other write functions it becomes a plain string.
const _openSync = fs.openSync, _writeSync = fs.writeSync, _closeSync = fs.closeSync;
const _writeFileSync = fs.writeFileSync;
fs.writeFileSync = function patchedWriteFileSync(file, data, options) {
  if (data instanceof LazyJson && (typeof file === 'string' || file instanceof URL)) return writeJsonStream(file, (data as Dict)[LAZY]);
  return _writeFileSync.call(fs, file, data instanceof LazyJson ? data.toString() : data, options);
};
for (const name of ['appendFileSync', 'writeFile', 'appendFile']) {
  const orig = (fs as Dict)[name];
  (fs as Dict)[name] = function (file: any, data: Dict, ...rest: any) { return orig.call(fs, file, data instanceof LazyJson ? data.toString() : data, ...rest); };
}
for (const name of ['writeFile', 'appendFile']) {
  const orig = (fs.promises as Dict)[name];
  (fs.promises as Dict)[name] = function (file: any, data: Dict, ...rest: any) { return orig.call(fs.promises, file, data instanceof LazyJson ? data.toString() : data, ...rest); };
}
syncBuiltinESMExports();   // so `import { writeFileSync } from 'fs'` also sees the patched version

process.on('exit', () => {
  try {
    const kb = process.resourceUsage().maxRSS;
    if (kb > 0) process.stdout.write(`[measure] peak memory ${Math.round(kb / 1024)} MB\n`);
  } catch { /* ignore */ }
});
