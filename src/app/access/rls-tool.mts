#!/usr/bin/env node
// rls-tool.mjs — child process for row-level security (rls.js, the row-level security design notes). Runs under a heap cap like every
// other step that touches report data, so a large dataset can never take the main process down.
//
//   node rls-tool.mjs scan   <json-dir> <cfg-json> <parts-dir>
//       Build step. Checks that EVERY data file is declared (rls.datasets or rls.public), then writes the kept data
//       PRE-SPLIT by scope value, so serving a view never parses JSON again:
//         <parts-dir>/<name>/_head.json    the dataset without its rows ({ meta, columns } or { "__array": true })
//         <parts-dir>/<name>/_parts.json   { "<scope value>": "p<n>.json.gz", … }
//         <parts-dir>/<name>/p<n>.json.gz  a JSON array of that value's rows
//         <parts-dir>/<name>.json.gz       a public dataset, whole
//       Prints one JSON line { ok, error?, values, rows }.
//   node rls-tool.mjs filter <data-dir> <out-json-dir> <cfg-json> <values-json | @file>
//       Serve step. Writes <out-json-dir>/<name>.json holding only the rows of <values>, by joining the pre-split
//       pieces (one piece in memory at a time). Public datasets are copied unchanged. Also reads the older layout
//       (<name>.json.gz holding every row), kept by builds made before pre-splitting.
//
// rls.datasets entries:
//   "sales": "region"                               the dataset has the scope column itself
//   "sales": { "via": "stores", "key": "store_code" } the dataset has no scope column: each row takes the scope value of
//                                                     the «stores» row with the same store_code (like a relationship in
//                                                     Power BI). «stores» must have the scope column itself, and a key may
//                                                     map to ONE scope value only. Rows whose key is not found are kept only
//                                                     for people who see all data.
//
// Several dimensions (cfg.dimensions has two or more, the row-level security v2 design notes): a row must match every one of them.
//   "sales":   { "region": "region", "category": "category" }   one column per dimension
//   "targets": { "region": "region", "category": false }        false = this dataset is not limited by that dimension
// The kept data is then one pack per dataset: gzipped blocks, one per combination of values that occurs, and an index:
//   <parts-dir>/<name>/rows.pack      the blocks, one after the other
//   <parts-dir>/<name>/_pack.json     { dims, blocks: [[[value | null, …], offset, length, rows], …] }   null = not limited
// and <values-json> of «filter» is { "<dimension>": null | [values] } with the dimensions in lower case.
//
// Data shape (dixi-query.mjs / default builder): { meta, columns, rows: [ {…}, … ] }, or a top-level array of objects.
'use strict';
import type { Dict, Fn } from '../types/core.js';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { same } from '../lib/samevalue.js';

const MAX_VALUES = 1000;            // distinct scope values offered as suggestions in the Access tab
const MAX_BLOCKS = 50000;           // combinations of values per dataset, several dimensions

function fail(msg: string): never { process.stdout.write(JSON.stringify({ ok: false, error: msg }) + '\n'); process.exit(2); }
const nameOf = (f: string) => f.replace(/\.json(\.gz)?$/i, '');
const has = (o: any, k: string) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
function rowsOf(doc: Dict, name: any) {
  if (Array.isArray(doc)) return doc;
  if (doc && typeof doc === 'object' && Array.isArray(doc.rows)) return doc.rows;
  fail(`Row-level security: dataset "${name}" is not a table ({ rows: [...] } or an array of rows), so its rows cannot be filtered.`);
}
function readDoc(file: any) {
  let buf = fs.readFileSync(file);
  if (file.endsWith('.gz')) buf = zlib.gunzipSync(buf);
  return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
}
const scopeKey = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '' : same(v));   // '' = belongs to no scope

const [mode, a1, a2, a3, a4Arg] = process.argv.slice(2);
// «@file»: a list of thousands of stores does not fit on a command line.
const a4 = a4Arg && a4Arg[0] === '@' ? fs.readFileSync(a4Arg.slice(1), 'utf8') : a4Arg;
let cfg;
try { cfg = JSON.parse(mode === 'scan' ? a2 : a3); } catch { fail('rls-tool: bad config argument'); }
const datasets = cfg.datasets || {};
const pub = new Set<any>(cfg.public || []);
const dims = (cfg.dimensions || []).map(String), multi = dims.length > 1;
const low = (x: unknown) => String(x).trim().toLowerCase();
const isVia = (d: any) => !!d && typeof d === 'object' && typeof d.via === 'string' && typeof d.key === 'string';

// ── scan ─────────────────────────────────────────────────────────────────────
if (mode === 'scan') {
  const outDir = a3;
  const files = fs.readdirSync(a1).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  const names = new Set(files.map(nameOf));
  for (const n of names) {
    if (!pub.has(n) && !has(datasets, n)) {
      fail(`Row-level security: dataset "${n}" is declared neither in rls.datasets nor in rls.public. `
        + 'The refresh was stopped to prevent exposing rows to everyone.');
    }
  }
  // Lookups needed by «via» datasets: target dataset → set of key columns.
  const needKeys: Dict = {};
  for (const [n, d] of Object.entries<any>(datasets)) {
    if (typeof d === 'string' || (multi && !isVia(d))) continue;
    if (multi ? !has(datasets, d.via) || isVia(datasets[d.via]) : typeof datasets[d.via] !== 'string') fail(`Row-level security: "${n}" reads its scope via "${d.via}", which must have its own scope column.`);
    if (!names.has(d.via)) fail(`Row-level security: "${n}" reads its scope via "${d.via}", but this refresh produced no "${d.via}" data.`);
    (needKeys[d.via] = needKeys[d.via] || new Set<any>()).add(d.key);
  }
  const lookups: Dict = {};               // "target|key" → Map(key value → scope value)
  const values = new Set<any>();
  const rowsCount: Dict = {};
  const byValue: Dict = {};               // dataset → { scope value → row count } — for «View as» counts in the Access tab
  fs.mkdirSync(outDir, { recursive: true });
  if (multi) scanMulti(outDir, names);

  const writeParts = (name: string, doc: any, rows: any, keyOf: Fn) => {
    const groups = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const dir = path.join(outDir, name);
    fs.mkdirSync(dir, { recursive: true });
    const head = Array.isArray(doc) ? { __array: true } : Object.fromEntries(Object.entries<any>(doc).filter(([k]) => k !== 'rows'));
    fs.writeFileSync(path.join(dir, '_head.json'), JSON.stringify(head));
    const index: Dict = {};
    let i = 0;
    byValue[name] = {};
    for (const [k, list] of groups) {
      byValue[name][k] = list.length;
      const file = `p${i++}.json.gz`;
      fs.writeFileSync(path.join(dir, file), zlib.gzipSync(JSON.stringify(list), { level: 6 }));
      index[k] = file;
    }
    fs.writeFileSync(path.join(dir, '_parts.json'), JSON.stringify(index));
    rowsCount[name] = rows.length;
  };

  // Direct datasets first: «via» datasets need their lookups.
  const order = [...names].sort((x, y) => (typeof datasets[x] === 'string' ? 0 : 1) - (typeof datasets[y] === 'string' ? 0 : 1));
  for (const name of order) {
    const file = path.join(a1, `${name}.json`);
    if (pub.has(name)) {
      fs.writeFileSync(path.join(outDir, `${name}.json.gz`), zlib.gzipSync(fs.readFileSync(file), { level: 6 }));
      rowsCount[name] = 'public';
      continue;
    }
    const d = datasets[name];
    const doc = readDoc(file);
    const rows = rowsOf(doc, name);
    if (typeof d === 'string') {
      if (rows!.length && !has(rows![0], d)) fail(`Row-level security: dataset "${name}" has no column "${d}" (declared in rls.datasets).`);
      for (const key of needKeys[name] || []) {
        if (rows!.length && !has(rows![0], key)) fail(`Row-level security: dataset "${name}" has no column "${key}", used to look up the scope of other datasets.`);
        const m = new Map();
        for (const r of rows!) {
          const kv = scopeKey(r[key]);
          if (!kv) continue;
          const sv = scopeKey(r[d]);
          if (m.has(kv) && m.get(kv) !== sv) {
            fail(`Row-level security: in "${name}", ${key} "${kv}" belongs to both "${m.get(kv)}" and "${sv}". `
              + 'A lookup key must map to one scope value.');
          }
          m.set(kv, sv);
        }
        lookups[`${name}|${key}`] = m;
      }
      for (const r of rows!) { const v = scopeKey(r[d]); if (v && values.size < MAX_VALUES) values.add(v); }
      writeParts(name, doc, rows, (r: Dict) => scopeKey(r[d]));
    } else {
      if (rows!.length && !has(rows![0], d.key)) fail(`Row-level security: dataset "${name}" has no column "${d.key}" (rls.datasets.${name}.key).`);
      const m = lookups[`${d.via}|${d.key}`];
      writeParts(name, doc, rows, (r: Dict) => m.get(scopeKey(r[d.key])) || '');
    }
  }
  process.stdout.write(JSON.stringify({ ok: true, values: [...values].sort(), rows: rowsCount, counts: byValue }) + '\n');
  process.exit(0);
}

function scanMulti(outDir: string, names: any) {
  const need: Dict = {}, lookups: Dict = {}, values = Object.fromEntries(dims.map((d: any) => [low(d), new Set<any>()])), rowsCount: Dict = {};
  for (const d of Object.values<any>(datasets)) if (isVia(d)) (need[d.via] = need[d.via] || new Set<any>()).add(d.key);
  const pack = (name: string, doc: any, rows: any, tupleOf: Fn) => {
    const groups = new Map();
    for (const r of rows) {
      const t = tupleOf(r), k = JSON.stringify(t);
      if (!groups.has(k)) groups.set(k, { t, rows: [] as any[] });
      groups.get(k).rows.push(r);
    }
    if (groups.size > MAX_BLOCKS) fail(`Row-level security: dataset "${name}" has ${groups.size.toLocaleString('en-US')} combinations of ${dims.join(', ')}; at most ${MAX_BLOCKS.toLocaleString('en-US')} are supported.`);
    const dir = path.join(outDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '_head.json'), JSON.stringify(Array.isArray(doc) ? { __array: true } : Object.fromEntries(Object.entries<any>(doc).filter(([k]) => k !== 'rows'))));
    const fd = fs.openSync(path.join(dir, 'rows.pack'), 'w'), blocks: any[] = [];
    let at = 0;
    for (const { t, rows: list } of groups.values()) {
      const z = zlib.gzipSync(JSON.stringify(list), { level: 6 });
      fs.writeSync(fd, z);
      blocks.push([t, at, z.length, list.length]);
      at += z.length;
    }
    fs.closeSync(fd);
    fs.writeFileSync(path.join(dir, '_pack.json'), JSON.stringify({ dims: dims.map(low), blocks }));
    rowsCount[name] = rows.length;
  };
  for (const name of [...names].sort((x, y) => (isVia(datasets[x]) ? 1 : 0) - (isVia(datasets[y]) ? 1 : 0))) {
    const file = path.join(a1, `${name}.json`);
    if (pub.has(name)) {
      fs.writeFileSync(path.join(outDir, `${name}.json.gz`), zlib.gzipSync(fs.readFileSync(file), { level: 6 }));
      rowsCount[name] = 'public';
      continue;
    }
    const d = datasets[name], doc = readDoc(file), rows = rowsOf(doc, name);
    if (isVia(d)) {
      if (rows!.length && !has(rows![0], d.key)) fail(`Row-level security: dataset "${name}" has no column "${d.key}" (rls.datasets.${name}.key).`);
      const m = lookups[`${d.via}|${d.key}`], none = dims.map(() => '');            // key not found: only for people with all data
      pack(name, doc, rows, (r: Dict) => m.get(scopeKey(r[d.key])) || none);
      continue;
    }
    const cols = dims.map((x: string | number) => d[x]);
    cols.forEach((c: unknown, i: string | number) => {
      if (c === false) return;
      if (typeof c !== 'string') fail(`Row-level security: rls.datasets.${name} does not say which column holds "${dims[i]}".`);
      if (rows!.length && !has(rows![0], c)) fail(`Row-level security: dataset "${name}" has no column "${c}" (declared in rls.datasets for "${dims[i]}").`);
    });
    const tupleOf = (r: Dict) => cols.map((c: any) => (c === false ? null : scopeKey(r[c])));
    for (const key of need[name] || []) {
      if (rows!.length && !has(rows![0], key)) fail(`Row-level security: dataset "${name}" has no column "${key}", used to look up the scope of other datasets.`);
      const m = new Map();
      for (const r of rows!) {
        const kv = scopeKey(r[key]); if (!kv) continue;
        const t = tupleOf(r), prev = m.get(kv);
        if (prev && JSON.stringify(prev) !== JSON.stringify(t)) fail(`Row-level security: in "${name}", ${key} "${kv}" belongs to both "${prev.join(' / ')}" and "${t.join(' / ')}". A lookup key must map to one combination of ${dims.join(', ')}.`);
        m.set(kv, t);
      }
      lookups[`${name}|${key}`] = m;
    }
    for (const r of rows!) tupleOf(r).forEach((v: any, i: string | number) => { const S = values[low(dims[i])]; if (v && S.size < MAX_VALUES) S.add(v); });
    pack(name, doc, rows, tupleOf);
  }
  process.stdout.write(JSON.stringify({ ok: true, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, [...v].sort()])), rows: rowsCount }) + '\n');
  process.exit(0);
}

// ── filter ───────────────────────────────────────────────────────────────────
if (mode === 'filter') {
  let want;
  if (multi) {
    let sc!: Dict;
    try { sc = JSON.parse(a4); } catch { fail('rls-tool: bad values argument'); }
    // Every dimension must be answered: one that is missing would otherwise read as «not limited».
    if (!sc || typeof sc !== 'object' || Array.isArray(sc) || dims.some((d: any) => !has(sc, low(d)))) fail('Row-level security: the scope does not cover every dimension of this report.');
    const keep = dims.map((d: any) => (sc[low(d)] === null ? null : new Set<any>(sc[low(d)].map(same))));
    fs.mkdirSync(a2, { recursive: true });
    for (const entry of fs.readdirSync(a1).sort()) {
      const src = path.join(a1, entry);
      if (!fs.statSync(src).isDirectory()) {
        const name = nameOf(entry);
        if (!/\.json\.gz$/i.test(entry)) continue;
        if (!pub.has(name)) fail(`Row-level security: stored dataset "${name}" is not declared and cannot be served.`);
        fs.writeFileSync(path.join(a2, `${name}.json`), zlib.gunzipSync(fs.readFileSync(src)));
        continue;
      }
      const head = JSON.parse(fs.readFileSync(path.join(src, '_head.json'), 'utf8')), pk = JSON.parse(fs.readFileSync(path.join(src, '_pack.json'), 'utf8'));
      if (JSON.stringify(pk.dims) !== JSON.stringify(dims.map(low))) fail(`Row-level security: stored dataset "${entry}" was split by other dimensions.`);
      const inp = fs.openSync(path.join(src, 'rows.pack'), 'r'), out = fs.openSync(path.join(a2, `${entry}.json`), 'w');
      const h = head.__array ? '' : JSON.stringify(head).slice(0, -1);
      fs.writeSync(out, head.__array ? '[' : h + (h.length > 1 ? ',' : '') + '"rows":[');
      let first = true;
      for (const [t, at, len] of pk.blocks) {
        if (!t.every((v: string | null, i: string | number) => v === null || keep[i] === null || (v !== '' && keep[i].has(same(v))))) continue;
        const buf = Buffer.alloc(len);
        fs.readSync(inp, buf, 0, len, at);
        const inner = zlib.gunzipSync(buf).toString('utf8').slice(1, -1);
        if (!inner) continue;
        fs.writeSync(out, (first ? '' : ',') + inner);
        first = false;
      }
      fs.writeSync(out, head.__array ? ']' : ']}');
      fs.closeSync(inp); fs.closeSync(out);
    }
    process.stdout.write(JSON.stringify({ ok: true }) + '\n');
    process.exit(0);
  }
  try { want = new Set<any>(JSON.parse(a4).map(same)); } catch { fail('rls-tool: bad values argument'); }
  fs.mkdirSync(a2, { recursive: true });
  for (const entry of fs.readdirSync(a1).sort()) {
    const src = path.join(a1, entry);
    if (fs.statSync(src).isDirectory()) {
      // Pre-split dataset: join the pieces of the wanted values, without parsing them.
      const head = JSON.parse(fs.readFileSync(path.join(src, '_head.json'), 'utf8'));
      const index = JSON.parse(fs.readFileSync(path.join(src, '_parts.json'), 'utf8'));
      const fd = fs.openSync(path.join(a2, `${entry}.json`), 'w');
      let prefix = '[', suffix = ']';
      if (!head.__array) {
        const h = JSON.stringify(head).slice(0, -1);
        prefix = h + (h.length > 1 ? ',' : '') + '"rows":[';
        suffix = ']}';
      }
      fs.writeSync(fd, prefix);
      let first = true;
      for (const v of Object.keys(index).sort()) {
        if (!v || !want!.has(same(v))) continue;
        const inner = zlib.gunzipSync(fs.readFileSync(path.join(src, index[v]))).toString('utf8').slice(1, -1);
        if (!inner) continue;
        fs.writeSync(fd, (first ? '' : ',') + inner);
        first = false;
      }
      fs.writeSync(fd, suffix);
      fs.closeSync(fd);
      continue;
    }
    if (!/\.json\.gz$/i.test(entry)) continue;
    const name = nameOf(entry);
    const out = path.join(a2, `${name}.json`);
    if (pub.has(name)) { fs.writeFileSync(out, zlib.gunzipSync(fs.readFileSync(src))); continue; }
    // Older layout: every row in one file, filter by parsing it.
    const col = datasets[name];
    if (typeof col !== 'string') fail(`Row-level security: stored dataset "${name}" is not declared and cannot be served.`);
    const keep = want!;
    const doc = readDoc(src);
    const kept = rowsOf(doc, name)!.filter((r: Dict) => r && keep.has(scopeKey(r[col])));
    fs.writeFileSync(out, JSON.stringify(Array.isArray(doc) ? kept : Object.assign({}, doc, { rows: kept })));
  }
  process.stdout.write(JSON.stringify({ ok: true }) + '\n');
  process.exit(0);
}

fail(`rls-tool: unknown mode «${mode}»`);
