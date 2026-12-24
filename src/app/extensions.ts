// extensions.ts — optional extension modules (docs/extensions.md).
//
// DIXI_EXTENSIONS is a comma-separated list of module paths or package names. Each module exports an object with optional
// hooks; the open build calls them at a few fixed places and, with no extension loaded, nothing changes: every hook has an
// "allow everything" default. A separate package (for example a hosted or enterprise layer) can add limits, a license page
// or settings cards this way, without patching any file of this repository.
//
// The loader never takes Dixi down: a module that cannot be loaded is skipped, a hook that throws is treated as if it
// were not there, and both are logged (a throwing hook once per hook, so a broken extension does not flood the log).
//
// Hooks run synchronously and must be quick: they sit on request paths. Cache anything expensive inside the extension.

import type { Dict, Req, Res } from './types/core.js';
import path = require('node:path');

let list: { name: string; mod: Dict }[] | null = null;
const warned = new Set<string>();

function warn(key: string, msg: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.log(`[extensions] ${msg}`);
}

function specs(env?: string) {
  return String((env === undefined ? process.env.DIXI_EXTENSIONS : env) || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function loadOne(spec: string): Dict {
  const isPath = /^(\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])/.test(spec);
  const target = isPath ? path.resolve(process.cwd(), spec) : require.resolve(spec, { paths: [process.cwd(), __dirname] });
  let mod = require(target);
  if (mod && typeof mod === 'object' && mod.default && typeof mod.default === 'object') mod = mod.default;
  if (!mod || typeof mod !== 'object') throw new Error('the module must export an object');
  return mod;
}

/** Load the modules named in DIXI_EXTENSIONS once (or `env` when given, for tests). Safe to call many times. */
function load(env?: string) {
  if (list && env === undefined) return list;
  list = [];
  warned.clear();
  for (const spec of specs(env)) {
    try {
      const mod = loadOne(spec);
      list.push({ name: String(mod.name || spec), mod });
      console.log(`[extensions] loaded ${list[list.length - 1].name}`);
    } catch (e) {
      console.log(`[extensions] could not load "${spec}": ${(e && e.message) || e} — skipped`);
    }
  }
  return list;
}
const all = () => load();

/** Does any loaded extension define this hook? (Callers use it to skip building a context nobody will read.) */
function has(hook: string) { return all().some((x) => typeof x.mod[hook] === 'function'); }

/** Call `hook` on every extension that has it and return the results of the calls that did not throw. */
function each(hook: string, ...args: any[]) {
  const out: any[] = [];
  for (const x of all()) {
    if (typeof x.mod[hook] !== 'function') continue;
    try {
      const r = x.mod[hook](...args);
      if (r && typeof r.then === 'function') { warn(`${x.name}:${hook}:async`, `${x.name}.${hook} returned a promise; hooks are synchronous, the result is ignored`); continue; }
      out.push(r);
    } catch (e) {
      warn(`${x.name}:${hook}:throw`, `${x.name}.${hook} threw: ${(e && e.message) || e} — ignored`);
    }
  }
  return out;
}

/** The first refusal message from `hook(ctx)`, or '' when every extension allows it (or none is loaded). */
function refusal(hook: string, ctx: Dict) {
  for (const r of each(hook, ctx)) if (typeof r === 'string' && r.trim()) return r.trim().slice(0, 500);
  return '';
}

/** Single sign-on: '' = allowed, otherwise the message to show. An extension refuses with `false` or a message. */
function ssoRefusal(req: Req) {
  for (const r of each('allowSso', req)) {
    if (r === false) return 'Single sign-on is not included in this plan.';
    if (typeof r === 'string' && r.trim()) return r.trim().slice(0, 500);
  }
  return '';
}

/** May «Powered by Dixi» be hidden? true unless an extension says `false`. */
function hidePoweredByAllowed() { return !each('allowHidePoweredBy').some((r) => r === false); }

const str = (v: any, n: number) => String(v == null ? '' : v).slice(0, n);

/** Extra Settings cards: [{ id, title, html }]. `html` is shown as is — it comes from code the operator installed. */
function settingsCards() {
  const out: any[] = [];
  for (const r of each('settingsCards')) {
    if (!Array.isArray(r)) continue;
    for (const c of r) {
      if (c && typeof c === 'object' && typeof c.html === 'string') out.push({ id: str(c.id, 40).replace(/[^\w-]/g, ''), title: str(c.title, 80), html: c.html.slice(0, 100000) });
    }
  }
  return out.slice(0, 10);
}

/** What the Settings → About card adds: [{ edition, lines: [..], notice }]. Text only (the page escapes it). */
function info() {
  const out: any[] = [];
  for (const r of each('info')) {
    if (!r || typeof r !== 'object') continue;
    out.push({
      edition: str(r.edition, 60),
      lines: (Array.isArray(r.lines) ? r.lines : []).slice(0, 8).map((l: any) => str(l, 300)).filter(Boolean),
      notice: str(r.notice, 300),
    });
  }
  return out;
}

/** The early request handler: true as soon as an extension has answered the request (returned true, or already wrote the response). */
function handleRequest(req: Req, res: Res, extra: Dict) {
  for (const x of all()) {
    if (typeof x.mod.onRequest !== 'function') continue;
    try {
      const r = x.mod.onRequest(req, res, extra);
      if (r === true || res.headersSent || res.writableEnded) return true;
    } catch (e) {
      warn(`${x.name}:onRequest:throw`, `${x.name}.onRequest threw: ${(e && e.message) || e} — ignored`);
      if (res.headersSent || res.writableEnded) return true;
    }
  }
  return false;
}

const names = () => all().map((x) => x.name);
export { load, has, refusal, ssoRefusal, hidePoweredByAllowed, settingsCards, info, handleRequest, names as list };
