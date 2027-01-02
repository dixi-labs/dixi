// rls.ts — row-level security: each viewer receives a report file that CONTAINS ONLY THEIR ROWS
// (design: the row-level security design notes).
//
// A Dixi report is a self-contained HTML file with every row embedded, so filtering in the browser would
// protect nothing (DevTools shows it all). Instead:
//   1. Build once per period, as before, but KEEP the period's JSON (gzipped) next to the period file:
//      <periods>/<date>.rls/{data/*.json.gz, template.html, meta.json}.
//   2. When someone opens the report, work out their scope (list of values of the scope dimension), filter the
//      kept JSON in a child process and embed it with the same inject-lean.mjs step. Cached per
//      (report, period, scope hash): 300 people in «North» share one file.
//
// Rules that must not be loosened:
//   • Every data file of a scoped report is declared: rls.datasets (name → scope column) or rls.public. Anything
//     else blocks the BUILD — no guessing (rls-tool.mjs scan).
//   • Default is deny: a viewer matching no scope rule gets zero rows, never the full file.
//   • A period without kept data (built before RLS was on, uploaded as finished HTML, restored from the store)
//     is NOT served to scoped viewers at all.
//   • Several dimensions (the row-level security v2 design notes): a row must match every one. The scope of a person is then
//     { region: ['North'] | null, category: … } (null = not limited by it) instead of a list, and a period that was kept
//     without one of the dimensions that limit this person is refused.
//   • Admins and report owners see everything (like Power BI: RLS applies to viewers).
//   • Rules stay in force whatever the package says. A package that forgets its «rls» block, a rollback to an old
//     version, a preview: scoped viewers are refused until an owner switches row-level security off on purpose
//     (weakens / turnOff). Until 19.12.2026 such a package silently showed every row to everyone.

import type { DimScope, FittedScope, Scope, Values } from '../types/access.js';
import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { removeDir } from '../lib/atomic.js';
import children = require('../lib/children.js');
import filecache = require('../lib/filecache.js');
import crypto = require('node:crypto');
import zlib = require('node:zlib');
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import TZ = require('../lib/tz.js');
import scopes = require('./scopes.js');   // the table of who sees which rows: rows of one report + rows every report shares
import { readBody, jsonTo, mail, failed } from '../lib/http-util.js';
import { same, sameAll } from '../lib/samevalue.js';

let ctx: any = null;   // { DATA, ROOT, REPORTS, cockpit, isAdmin, childEnv, heapOf, postProcess }

const NAME_RE = /^[A-Za-z0-9_.-]{1,60}$/;
const COL_RE = /^[^\u0000-\u001f"\\]{1,80}$/;
const VALUE_MAX = 120;
const RULES_MAX = 300;
const VALUES_PER_RULE = 200;
const VIEW_TIMEOUT_MS = 10 * 60000;
const MCP_MAX_JSON = 200 * 1048576;
const baseIdOf = (id: string | null) => String(id || '').replace(/-preview$/, '');

function init(c: any) { ctx = c; }

// ── spec.json ─────────────────────────────────────────────────────────────────
const DIM_RE = /^[A-Za-z0-9_][A-Za-z0-9_ -]{0,39}$/;
const dk = (x: string | null) => String(x == null ? '' : x).trim().toLowerCase();
const isVia = (d: any) => !!d && typeof d === 'object' && !Array.isArray(d) && (d.via !== undefined || d.key !== undefined);
function colFor(d: any, dim: any) { const k = Object.keys(d || {}).find((x) => dk(x) === dk(dim)); return k === undefined ? undefined : d[k]; }
/** Shape check of `rls` at package upload. Returns an error string, or '' when fine / not declared. */
function checkSpec(spec: Dict) {
  if (!spec || spec.rls === undefined) return '';
  const r = spec.rls;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'spec.json: "rls" must be an object { dimension, datasets, public }.';
  const extra = Object.keys(r).filter((k) => !['dimension', 'dimensions', 'datasets', 'public'].includes(k));
  if (extra.length) return `spec.json: unknown key in "rls": ${extra[0].slice(0, 30)}.`;
  if (r.dimension !== undefined && r.dimensions !== undefined) return 'spec.json: use rls.dimension (one) or rls.dimensions (several), not both.';
  const many = r.dimensions !== undefined;
  if (many) {
    if (!Array.isArray(r.dimensions) || !r.dimensions.length || r.dimensions.length > 4) return 'spec.json: rls.dimensions must list 1 to 4 short names, such as ["region", "category"].';
    const bad = r.dimensions.find((d: string) => typeof d !== 'string' || !DIM_RE.test(d) || ['via', 'key'].includes(dk(d)));
    if (bad !== undefined) return `spec.json: "${String(bad).slice(0, 40)}" is not a valid name in rls.dimensions.`;
    if (new Set<any>(r.dimensions.map(dk)).size !== r.dimensions.length) return 'spec.json: rls.dimensions lists a name twice.';
  } else if (!/^[A-Za-z0-9_ -]{1,40}$/.test(String(r.dimension || ''))) return 'spec.json: rls.dimension is required (a short name such as "region").';
  const ds = r.datasets === undefined ? {} : r.datasets;
  if (!ds || typeof ds !== 'object' || Array.isArray(ds)) return 'spec.json: rls.datasets must be an object { "<dataset>": "<scope column>" }.';
  const pub = r.public === undefined ? [] : r.public;
  if (!Array.isArray(pub)) return 'spec.json: rls.public must be an array of dataset names.';
  for (const k of Object.keys(ds)) {
    if (!NAME_RE.test(k)) return `spec.json: rls.datasets has an invalid dataset name "${k.slice(0, 40)}".`;
    const d = ds[k];
    if (isVia(d)) {
      // Relationship-style: { "via": "<dataset with the scope column>", "key": "<column in both>" }.
      if (Object.keys(d).some((x) => x !== 'via' && x !== 'key')) return `spec.json: rls.datasets.${k} takes only "via" and "key".`;
      if (typeof d.via !== 'string' || !Object.prototype.hasOwnProperty.call(ds, d.via) || isVia(ds[d.via])) return `spec.json: rls.datasets.${k}.via must name a dataset that has its own scope column.`;
      if (typeof d.key !== 'string' || !COL_RE.test(d.key)) return `spec.json: rls.datasets.${k}.key must be a column name present in both datasets.`;
    } else if (many) {
      // Every dimension answered, for every dataset: a column, or false = «not limited by it». Nothing is assumed.
      if (!d || typeof d !== 'object' || Array.isArray(d)) return `spec.json: rls.datasets.${k} must give a column for each dimension: { ${r.dimensions.map((x: any) => `"${x}": "<column>"`).join(', ')} }. Write false for a dimension that does not limit this dataset.`;
      const odd = Object.keys(d).find((x) => !r.dimensions.some((y: any) => dk(y) === dk(x)));
      if (odd !== undefined) return `spec.json: rls.datasets.${k} has "${odd.slice(0, 40)}", which is not in rls.dimensions.`;
      for (const x of r.dimensions) {
        const c = colFor(d, x);
        if (c === undefined) return `spec.json: rls.datasets.${k} does not say which column holds "${x}". Write false if this dataset is not limited by it.`;
        if (c !== false && (typeof c !== 'string' || !COL_RE.test(c))) return `spec.json: rls.datasets.${k}.${x} must be a column name, or false.`;
      }
      if (r.dimensions.every((x: any) => colFor(d, x) === false)) return `spec.json: rls.datasets.${k} is limited by no dimension. List it in rls.public if everyone may see it.`;
    } else if (typeof d !== 'string' || !COL_RE.test(d)) {
      return `spec.json: rls.datasets.${k} must be the name of the scope column, or { "via": "<dataset>", "key": "<column>" }.`;
    }
    if (pub.includes(k)) return `spec.json: dataset "${k}" is in both rls.datasets and rls.public.`;
  }
  for (const k of pub) if (typeof k !== 'string' || !NAME_RE.test(k)) return 'spec.json: rls.public has an invalid dataset name.';
  if (!Object.keys(ds).length) return 'spec.json: rls.datasets must list at least one dataset to filter.';
  const never = many ? r.dimensions.find((x: any) => !Object.values<any>(ds).some((d) => !isVia(d) && colFor(d, x) !== false)) : undefined;
  if (never !== undefined) return `spec.json: no dataset is limited by "${never}". Remove it from rls.dimensions.`;
  // .sql / range / path queries write exactly <label>.json, so we can check them now. .mjs queries name their own
  // files; those are checked at build time (rls-tool.mjs scan).
  for (const q of spec.queries || []) {
    if (q && q.file && q.file.endsWith('.mjs')) continue;
    if (q && q.label && !ds[q.label] && !pub.includes(q.label)) {
      return `spec.json: query "${q.label}" is not in rls.datasets or rls.public. Every dataset of a report with row-level security must be declared.`;
    }
  }
  return '';
}
/** The `rls` block in one form: { dimension, dimensions: [names], datasets, public }. A list with one name is the single form. */
function cfgFromSpec(spec: Dict) {
  const r = spec && spec.rls; if (!r) return null;
  const names = (Array.isArray(r.dimensions) ? r.dimensions : [r.dimension]).map((x: any) => String(x).trim()), src = r.datasets || {}, ds: Dict = {};
  for (const k of Object.keys(src)) {
    const d = src[k];
    ds[k] = isVia(d) || typeof d === 'string' ? d : names.length > 1 ? Object.fromEntries(names.map((x: any) => [x, colFor(d, x)])) : colFor(d, names[0]);
  }
  return { dimension: names[0], dimensions: names, datasets: ds, public: r.public || [] };
}
function cfgFromDir(dir: string) {
  if (!dir) return null;
  try { return cfgFromSpec(filecache.json(path.join(dir, 'spec.json'))); } catch { return null; }
}
/** '' when the report has no package at all — a manually uploaded report has no `dir`. Before 14.12.2026 this
 *  called path.isAbsolute(undefined) for those reports, which threw out of the Share links page and restarted the app. */
function pkgDirOf(r: Dict) {
  const act = ctx.cockpit.activePkgDir(r);
  if (act) return act;
  if (!r || typeof r.dir !== 'string' || !r.dir) return '';
  return path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir);
}
/** RLS config of a report (its ACTIVE package; a preview uses its own package). null = no RLS. */
function cfgOf(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id);
  return r ? cfgFromDir(pkgDirOf(r)) : null;
}
/** The package is there by name but cannot be read (its folder is gone, or spec.json is damaged): Dixi cannot tell whether it limits
 *  rows, so it does as if it did, and people who are not owners are refused until the package is back. */
function unreadable(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id), dir = r ? pkgDirOf(r) : ''; if (!dir) return false;
  const f = path.join(dir, 'spec.json');
  try { if (!fs.existsSync(dir)) return true; if (!fs.existsSync(f)) return false; return filecache.json(f) === null; } catch { return true; }
}
/** Enforced: the package declares it, or the report has rules, or this is the preview of a report that declares it.
 *  `counts` = scopes.ownCounts() read a moment ago, for whoever asks about every report at once. */
const isOn = (id: string, counts?: any) => !!cfgOf(id) || (counts ? counts.get(baseIdOf(id)) || 0 : scopes.ownCount(baseIdOf(id))) > 0 || (id !== baseIdOf(id) && !!cfgOf(baseIdOf(id))) || unreadable(id);
/** Which dimensions limit one dataset: { region: '<column>', category: false }, through its «via» dataset if it has one. */
function limitsOf(c: Dict, k: string) {
  const d = (c.datasets || {} as Dict)[k], own = isVia(d) ? c.datasets[d.via] : d, names = (c.dimensions || [c.dimension]).filter(Boolean);
  if (own === undefined || (c.public || []).includes(k)) return Object.fromEntries(names.map((x: any) => [dk(x), false]));
  return Object.fromEntries(names.map((x: any) => [dk(x), typeof own === 'string' ? own : colFor(own, x) || false]));
}
/** What a package in `dir` would open to everybody compared with the published report. null = nothing.
 *  → { off: true } no «rls» block although the report limits rows today · { opened: ['sales'] } datasets limited today, public in it
 *  · { dropped: ['category'] } a dimension that limits rows today and no longer does, for the report or for one dataset. */
function weakens(id: string, dir: any, spec?: any, was?: any) {         // spec: of a package that is not stored (a dry run) · was: of the draft it follows, when nothing is published
  const base = baseIdOf(id), current = cfgOf(base) || (was ? cfgFromSpec(was) : null), rules = scopes.ownCount(base);
  if (!current && !rules) return null;
  const next = spec ? cfgFromSpec(spec) : cfgFromDir(dir);
  if (!next) return { off: true, opened: [] as any[], dropped: [] as any[], rules };
  // Also a dataset that did not exist before: nothing says that its rows are not the limited ones under another name.
  const opened = current ? next.public.filter((k: any) => !(current.public || []).includes(k)) : [], dropped: any[] = [];
  if (current) for (const d of current.dimensions) {
    // Limited by a level below (region → its stores) is stricter, not looser.
    const now = (o: Dict) => Object.keys(o).some((x) => o[x] !== false && (x === dk(d) || scopes.up(x).includes(dk(d))));
    if (!next.dimensions.some((x: any) => dk(x) === dk(d) || scopes.up(x).includes(dk(d)))) { dropped.push(d); continue; }
    for (const k of Object.keys(current.datasets)) if (next.datasets[k] !== undefined && limitsOf(current, k)[dk(d)] !== false && !now(limitsOf(next, k))) dropped.push(`${d} (${k})`);
  }
  return opened.length || dropped.length ? { off: false, opened, dropped, rules } : null;
}
/** The sentence for the person (or the AI) who sends or publishes such a package. */
const weakensText = (w: Dict) => (w.off
  ? 'The published report limits the rows each user can see. This package has no "rls" block: everyone who can open the report would see all rows.'
  : w.dropped.length ? `Rows are currently limited by ${w.dropped.join(', ')}. This package no longer uses that limit: people would see more rows than they do today.`
  : `The published report limits the rows each user can see. This package declares ${w.opened.join(', ')} as public: everyone who can open the report would see all of its rows.`);
/** Switch row-level security off for good: an owner confirmed it. */
function turnOff(id: string, by: string) {
  const base = baseIdOf(id);
  scopes.clearOwn(base, by);
  if (ctx.note) ctx.note(base, `${by} switched row-level security off: everyone who can open the report sees all rows`);
}

// ── who sees what ─────────────────────────────────────────────────────────────
/** The dimensions a report limits rows by, as its package writes them ([] = none). */
function dimsOf(id: string) { const c = cfgOf(baseIdOf(id)) || cfgOf(`${baseIdOf(id)}-preview`); return c ? c.dimensions : []; }
const dimOf = (id: string) => dimsOf(id)[0] || '';
/** The report's OWN rules: [{ kieu: 'nguoi' | 'nhom' | 'all', id, values }], or with `scope: { region: [...] }` when the report
 *  has several dimensions. The shared table comes on top (scopeFor). */
function rulesOf(id: string) { return scopes.own(baseIdOf(id), dimsOf(id)); }
/** Every dimension in use, with the reports and the values found in their published period: [{ key, name, reports, values, partial }]. */
let dimsMemo: any = null;
function dims() {
  if (dimsMemo && Date.now() - dimsMemo.at < 10000) return dimsMemo.ds;
  const m = new Map();
  for (const r of ctx.REPORTS) {
    const c = /-preview$/.test(r.id) ? null : cfgOf(r.id); if (!c) continue;
    const period = ctx.cockpit.activePeriod(r.id), kept = (period && metaOf(r.id, period)) || {};
    for (const name of c.dimensions) {
      const k = dk(name), d = m.get(k) || { key: k, name, reports: [] as any[], set: new Set<any>(), partial: false }, vs = valuesIn(kept, k, c);
      m.set(k, d); d.reports.push(r.id);
      if (vs.length >= 1000) d.partial = true;           // rls-tool.mjs stops listing there
      vs.forEach((v: any) => d.set.add(v));
    }
  }
  dimsMemo = { at: Date.now(), ds: [...m.values()].map((d) => ({ key: d.key, name: d.name, reports: d.reports, values: [...d.set].sort(), partial: d.partial })) };
  return dimsMemo.ds;
}
/** Values of one dimension found in a kept period (split by one dimension: a list; by several: a list per dimension). */
function valuesIn(kept: Dict, k: string, c: Dict) {
  if (Array.isArray(kept.values)) return c.dimensions.length === 1 || dk((kept.cfg || {} as Dict).dimension) === k ? kept.values : [];
  return (kept.values || {} as Dict)[k] || [];
}
/** The shared table changed: prepare the files people of these dimensions will ask for. */
function changed(keys: any, report: any) {
  for (const d of dims()) if (keys.includes(d.key)) for (const id of d.reports) if (!report || id === report) prewarm(id, ctx.cockpit.activePeriod(id));
}
/** A person's scope on a report: null = everything. One dimension: a sorted list of values (possibly empty = no rows).
 *  Several: { <dimension in lower case>: null | [values] }; one empty list = no rows at all. */
function scopeFor(user: User, id: string): Scope {
  const base = baseIdOf(id);
  if (ctx.isAdmin(user)) return null;
  if (ctx.cockpit.canOwn(user, base)) return null;
  return limits(mail(user && user.email), base).scope;
}
/** The same for a person who is neither admin nor owner, with everything that led to it. */
function limits(e: string, base: string): { scope: Scope; dims: DimScope[]; lacking: string[] } {
  const ds = dimsOf(base);
  if (!ds.length) return { scope: [], dims: [], lacking: [] };
  if (ds.length < 2) {
    const name = ds[0], gs = scopes.grants(name, e, base, { any: true }), v = scopes.valuesOf(gs);
    return { scope: v, dims: [{ name, key: dk(name), grants: gs, values: v }], lacking: v && !v.length ? [name] : [] };
  }
  const keys = ds.map(dk), through = (g: Dict) => !!g.from && keys.includes(dk(g.from.dimension));
  const out: DimScope[] = ds.map((name: string) => {
    let gs = scopes.grants(name, e, base);
    // A report limited by region AND store: «region = North» must not turn «store = N1» into every store of North. The region
    // stands for its stores only for a person who has no store of their own.
    if (gs.some(through) && gs.some((g) => !through(g))) gs = gs.filter((g) => !through(g));
    return { name, key: dk(name), grants: gs, values: scopes.valuesOf(gs) };
  });
  // «Not limited by this dimension» is for people Dixi knows, who never had a row in it: somebody without any row stays without
  // data, and a row that ended does not open more than it closed.
  const knownTo = out.some((d) => d.grants.some((g) => g.value !== null));
  for (const d of out) if (!d.grants.length && knownTo && scopes.missing(d.name) === 'all' && !scopes.hadRow(d.name, e)) { d.values = null; d.free = true; }
  const scope = out.every((d) => d.values === null) ? null : Object.fromEntries(out.map((d) => [d.key, d.values]));
  return { scope, dims: out, lacking: out.filter((d) => d.values && !d.values.length).map((d) => d.name) };
}
/** No row can match. */
const isEmpty = (sc: Scope) => sc !== null && (Array.isArray(sc) ? !sc.length : Object.values(sc).some((v) => v && !v.length));
/** For people, AI and log lines: «region: North, Central · category: all». */
function scopeText(sc: Scope, id: string): string {
  if (sc === null) return 'all data';
  if (isEmpty(sc)) return 'no data';
  const l = (v: Values) => (v === null ? 'all' : v.length > 6 ? `${v.slice(0, 5).join(', ')} and ${v.length - 5} more` : v.join(', '));
  const name = (k: string) => dimsOf(id).find((d: any) => dk(d) === k) || k;
  return Array.isArray(sc) ? `${dimOf(id) || 'scope'}: ${l(sc)}` : Object.keys(sc).map((k) => `${name(k)}: ${l(sc[k])}`).join(' · ');
}
/** Why a person gets their scope — for «View as» and the rules for all reports. Values that share a reason are one line. */
function explain(email: string, id: string) {
  const base = baseIdOf(id), m = new Map();
  for (const d of limits(mail(email), base).dims) {
    for (const g of d.grants) {
      const k = [d.key, g.via, g.source, g.until, g.report, g.from ? `${g.from.dimension}=${g.from.value}` : ''].join('\n');
      if (!m.has(k)) m.set(k, { dimension: d.name, shared: !g.report, values: [] as any[], via: g.via, source: g.source, until: g.until, from: g.from });
      if (g.value !== null) m.get(k).values.push(g.value);
    }
    if (d.free) m.set(d.key, { dimension: d.name, shared: true, free: true, values: ['*'] });
  }
  return [...m.values()];
}
function setRules(id: string, rules: any, by: string) {
  const base = baseIdOf(id), ds = dimsOf(base), many = ds.length > 1;
  const seen = new Set<any>();
  const clean: any[] = [];
  const list = (raw: any) => {
    const values = sameAll((Array.isArray(raw) ? raw : []).map((v) => String(v).trim()).filter(Boolean));
    if (values.length > VALUES_PER_RULE) throw new Error(`At most ${VALUES_PER_RULE} values per rule.`);
    if (values.some((v) => v.length > VALUE_MAX)) throw new Error(`A value is longer than ${VALUE_MAX} characters.`);
    if (values.includes('*') && values.length > 1) throw new Error('"*" (all data) cannot be combined with other values in the same rule.');
    return values;
  };
  for (const g of (Array.isArray(rules) ? rules : []).slice(0, RULES_MAX)) {
    const kind = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    if (!kind) throw new Error('Each rule requires a user, a group or Everyone.');
    const gid = kind === 'all' ? '' : kind === 'nguoi' ? mail(g.id) : String(g.id || '').trim();
    if (kind === 'nguoi' && !/^[^\s@]+@[^\s@]+$/.test(gid)) throw new Error(`Not an email address: ${String(g.id).slice(0, 60)}`);
    if (kind === 'nhom' && !(ctx.cockpit.listGroups() || []).some((x: Dict) => x.id === gid)) throw new Error(`No such group: ${gid.slice(0, 40)}`);
    const key = `${kind}:${gid}`;
    if (seen.has(key)) throw new Error(`${kind === 'all' ? 'Everyone' : gid} has more than one rule. Merge the values into one rule.`);
    seen.add(key);
    if (!many) { clean.push({ kieu: kind, id: gid, values: list(g.values) }); continue; }
    if (!g.scope || typeof g.scope !== 'object' || Array.isArray(g.scope)) throw new Error(`This report limits rows by ${ds.join(' and ')}: give the values of each.`);
    const odd = Object.keys(g.scope).find((k) => !ds.some((d: any) => dk(d) === dk(k)));
    if (odd !== undefined) throw new Error(`This report does not limit rows by "${odd.slice(0, 40)}".`);
    clean.push({ kieu: kind, id: gid, scope: Object.fromEntries(ds.map((d: any) => [dk(d), list(colFor(g.scope, d))])) });
  }
  scopes.setOwn(base, ds, clean, by);
  return clean;
}

// ── what a person gets, in numbers ────────────────────────────────────────────
/** Rows of each limited dataset that a scope reaches in a kept period: [{ name, n, total }], or null when there are no counts. */
function rowsIn(id: string, d: any, sc: Scope) {
  const m = d && metaOf(id, d); if (!m) return null;
  const c = m.cfg || {}, f = fit(sc, c, id), out: any[] = [];
  if (f === undefined) return null;
  const want = f && !Array.isArray(f) ? sets(f) : null;
  for (const name of Object.keys(c.datasets || {})) {
    const total = Number((m.rows || {} as Dict)[name]) || 0;
    if (f === null) { out.push({ name, total, n: total }); continue; }
    if ((c.dimensions || []).length > 1) { const pk = packOf(id, d, name); if (pk) out.push({ name, total, n: pk.blocks.reduce((s: any, b: any[]) => s + (matches(b[0], pk.dims, want) ? b[3] : 0), 0) }); continue; }
    const per = (m.counts || {} as Dict)[name]; if (per) out.push({ name, total, n: (f as string[]).reduce((s: number, v) => s + (per[v] || 0), 0) });       // one dimension: a list
  }
  return out;
}
/** «Check a person» on one report. */
function tryAs(id: string, email: string) {
  const base = baseIdOf(id), e = mail(email), all = !!ctx.isAdmin({ email: e }) || !!ctx.cockpit.canOwn({ email: e }, base), opens = all || !!ctx.cockpit.canView({ email: e }, base);
  const l = all ? { scope: null, lacking: [] as any[] } : limits(e, base), period = ctx.cockpit.activePeriod(base) || '';
  const ready = !period || l.scope === null || (hasData(base, period) && fit(l.scope, (metaOf(base, period) || {} as Dict).cfg, base) !== undefined);
  return { id: base, name: nameOf(base), opens, all, locked: !cfgOf(base), dims: dimsOf(base), scope: l.scope, lacking: l.lacking, text: scopeText(l.scope, base), why: all ? [] : explain(e, base), rows: opens && ready ? rowsIn(base, period, l.scope) : null, ready };
}
const nameOf = (id: string) => (ctx.reportName ? ctx.reportName(id) : id);
const secured = () => ctx.REPORTS.filter((r: Dict) => !/-preview$/.test(r.id) && isOn(r.id));
const tryAll = (email: string) => secured().map((r: Dict) => tryAs(r.id, email));
/** Who may open a report and would see no row: people by name; a group when no row reaches the group itself (its members may
 *  still have rows as persons). */
function without(id: string) {
  const base = baseIdOf(id), ds = dimsOf(base), today = TZ.day(Date.now()), open = limits('', base), everyone = !isEmpty(open.scope), list: any[] = [];
  const grants = (ctx.cockpit.grantsOf(base) || []).filter((g: Dict) => g.vai !== 'chu' && !(g.den && g.den < today));
  for (const g of grants) {
    if (everyone) break;
    if (g.kieu === 'nguoi') { if (!ctx.isAdmin({ email: mail(g.id) }) && isEmpty(limits(mail(g.id), base).scope)) list.push({ kieu: 'nguoi', id: mail(g.id) }); continue; }
    if (g.kieu !== 'nhom') { list.push({ kieu: 'all', id: '' }); continue; }
    const has = (d: any, i: number) => scopes.grants(d, `group:${g.id}`, base, { alone: true, any: ds.length < 2 }).concat(open.dims[i].grants).some((x) => x.value !== null);
    const each = ds.map((d: any, i: any) => ({ has: has(d, i), free: ds.length > 1 && scopes.missing(d) === 'all' }));
    if (each.some((x: Dict) => x.has) && !each.some((x: Dict) => !x.has && !x.free)) continue;
    // The group has no row of its own, but each of its people may: «Store managers», one store per person.
    const people = ((ctx.cockpit.listGroups() || []).find((x: Dict) => x.id === g.id) || {} as Dict).emails || [];
    if (people.length && people.every((e: string) => !isEmpty(limits(mail(e), base).scope))) continue;
    list.push({ kieu: 'nhom', id: g.id });
  }
  return { viewers: grants.length, list };
}
/** Reports that limit their rows, and who would open them and see nothing: Access → Reports. `of`: only these. */
function audit(of?: (id: string) => boolean) {
  const groups = ctx.cockpit.listGroups() || [];
  return secured().filter((r: Dict) => !of || of(r.id)).map((r: Dict) => {
    const w = without(r.id), period = ctx.cockpit.activePeriod(r.id) || '', c = cfgOf(r.id), m = period && metaOf(r.id, period);
    return { id: r.id, name: nameOf(r.id), dims: c ? c.dimensions : [], locked: !c, stale: !!c && !!period && (!m || !covers(m.cfg, c)), viewers: w.viewers, none: w.list.length,
      names: w.list.slice(0, 12).map((x) => (x.kieu === 'all' ? 'Everyone' : x.kieu === 'nhom' ? (groups.find((y: Dict) => y.id === x.id) || {} as Dict).ten || x.id : x.id)) };
  });
}

// ── kept period data ──────────────────────────────────────────────────────────
const rlsDir = (id: string, d: any) => ctx.cockpit.periodPath(id, d).replace(/\.html$/, '.rls');
const hasData = (id: string, d: any) => fs.existsSync(path.join(rlsDir(id, d), 'meta.json'));
function metaOf(id: string, d: any) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(rlsDir(id, d), 'meta.json'), 'utf8'));
    // A period kept before values were compared by lib/samevalue.ts has them as the data wrote them.
    const l = (vs: any) => (Array.isArray(vs) ? sameAll(vs).sort() : vs);
    if (Array.isArray(m.values)) m.values = l(m.values); else for (const k of Object.keys(m.values || {})) m.values[k] = l(m.values[k]);
    for (const k of Object.keys(m.counts || {})) { const o: Dict = {}; for (const [v, n] of Object.entries<any>(m.counts[k] || {})) o[same(v)] = (o[same(v)] || 0) + n; m.counts[k] = o; }
    return m;
  } catch { return null; }
}
/** removeDir: a filtered view may be being written there in the background (prewarm). */
function drop(id: string, d: any) { removeDir(rlsDir(id, d)); }
/** Move a period's kept data from one report to another (preview → report at Activate). */
function carry(fromId: string, toId: string, d: any) {
  const src = rlsDir(fromId, d);
  if (!fs.existsSync(src)) return;
  const dst = rlsDir(toId, d);
  removeDir(dst);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(path.join(src), dst, { recursive: true, filter: (s) => !s.includes(`${path.sep}views`) });
  setImmediate(() => prewarm(toId, d));
}

function child(args: any, env: any, timeoutMs: number | undefined) {
  return children.run(children.PAGE, () => new Promise<any>((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd: ctx.ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timed out')); }, timeoutMs);
    p.stdout.on('data', (c) => { out += c; if (out.length > 4e6) out = out.slice(-4e6); });
    p.stderr.on('data', (c) => { err += c; if (err.length > 2e4) err = err.slice(-2e4); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      const last = out.trim().split('\n').pop() || '';
      let j = null;
      try { j = JSON.parse(last); } catch { /* inject-lean prints log lines */ }
      if (j && j.ok === false) return reject(new Error(j.error));
      if (code !== 0) return reject(new Error((err || out).trim().split('\n').slice(-3).join(' ').slice(0, 400) || `exit ${code}`));
      resolve(j || { ok: true, log: out });
    });
  }));
}
/** Build step, BEFORE the period is saved: every data file must be declared and its scope column present.
 *  Throws (= the build fails) otherwise. Returns { values, rows } for keep(). */
async function scan(id: string, jsonDir: any, cfg: any, heapMb: any, partsDir: any) {
  fs.rmSync(partsDir, { recursive: true, force: true });
  return child([path.join(ctx.ROOT, 'access', 'rls-tool.mjs'), 'scan', jsonDir, JSON.stringify(cfg), partsDir],
    ctx.childEnv({}, heapMb), VIEW_TIMEOUT_MS);
}
/** Build step, AFTER savePeriod: keep this period's pre-split data (written by scan) + the builder template. */
async function keep(id: string, d: any, partsDir: any, tplFile: any, cfg: any, scanned: Dict) {
  const dir = rlsDir(id, d);
  const tmp = `${dir}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  fs.mkdirSync(tmp, { recursive: true });
  try {
    try { fs.renameSync(partsDir, path.join(tmp, 'data')); }
    catch { fs.cpSync(partsDir, path.join(tmp, 'data'), { recursive: true }); fs.rmSync(partsDir, { recursive: true, force: true }); }
    fs.copyFileSync(tplFile, path.join(tmp, 'template.html'));
    fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ cfg, values: scanned.values || [], rows: scanned.rows || {}, counts: scanned.counts || {}, at: Date.now() }));
    removeDir(dir);
    fs.renameSync(tmp, dir);
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}

/** The pack index of one dataset (several dimensions), or null. */
function packOf(id: string, d: any, name: string) { try { return JSON.parse(fs.readFileSync(path.join(rlsDir(id, d), 'data', name, '_pack.json'), 'utf8')); } catch { return null; } }
/** Does a block of rows with these values belong to a scope? null in the block = this dataset is not limited by that dimension. */
const matches = (t: any[], ds: Dict, f: any) => t.every((v: string | null, i: string | number) => v === null || f[ds[i]] === null || (v !== '' && !!f[ds[i]] && f[ds[i]].has(same(v))));
const sets = (f: Dict) => Object.fromEntries(Object.keys(f).map((k) => [k, f[k] === null ? null : new Set<any>(f[k].map(same))]));
/** Is a period split by every dimension of today's package? */
const covers = (kept: Dict, cfg: Dict, only?: any) => cfg.dimensions.filter((d: any) => !only || only.includes(dk(d))).every((d: any) => ((kept || {} as Dict).dimensions || [(kept || {} as Dict).dimension]).some((x: any) => x && dk(x) === dk(d))
  && Object.keys(cfg.datasets).every((k) => limitsOf(cfg, k)[dk(d)] === false || !((kept.datasets || {} as Dict)[k] !== undefined || (kept.public || []).includes(k)) || limitsOf(kept, k)[dk(d)] !== false));
/** A scope with every value in its one form. A share link keeps the values as they were typed. */
const sameScope = (sc: Scope): Scope => (sc === null ? null : Array.isArray(sc) ? sameAll(sc).sort() : Object.fromEntries(Object.keys(sc).map((k) => [k, sc[k] === null ? null : sameAll(sc[k] as string[]).sort()])));
/** A scope in the form a kept period was split by: null = everything, undefined = this period cannot be filtered that way (the
 *  caller refuses). A period may be older than the dimensions of today: then every dimension that limits this person must be
 *  among those it was split by. */
function fit(scope: Scope, cfg: Dict, id: string): FittedScope {
  const sc = sameScope(scope);
  if (sc === null) return null;
  // Today's package decides what must be limited; a period kept before a dataset was limited still holds it open.
  const today = cfgOf(id); if (!today || !cfg) return undefined;
  if (!isEmpty(sc) && !covers(cfg, today, Array.isArray(sc) ? [dk(dimOf(id))] : Object.keys(sc).filter((k) => sc[k] !== null))) return undefined;
  const kept = ((cfg && cfg.dimensions) || [cfg && cfg.dimension]).filter(Boolean).map(dk);
  if (kept.length < 2) {
    if (Array.isArray(sc)) return sc;
    if (isEmpty(sc)) return [];
    const limiting = Object.keys(sc).filter((k) => sc[k] !== null);
    return limiting.length === 1 && limiting[0] === kept[0] ? sc[limiting[0]] : undefined;
  }
  if (isEmpty(sc)) return Object.fromEntries(kept.map((k: any) => [k, []]));
  const o = Array.isArray(sc) ? { [dk(dimOf(id))]: sc } : sc;
  if (Object.keys(o).some((k) => o[k] !== null && !kept.includes(k))) return undefined;
  return Object.fromEntries(kept.map((k: string | number) => [k, o[k] === undefined ? null : o[k]]));
}

// ── filtered views ────────────────────────────────────────────────────────────
const html = (v: string | null) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
/** A line on the page of a person who sees part of the data, also in print: a partial total must not be taken for the company's.
 *  No script: <details> opens the full list. */
function labelOf(sc: Exclude<Scope, null>, id: string) {
  const css = '\n<style>#dixiScope{position:fixed;left:12px;bottom:12px;z-index:2147483000;max-width:min(420px,calc(100vw - 150px));font:12.5px/1.45 system-ui,Segoe UI,sans-serif;color:#1d2238;background:#fff;border:1px solid #cfd4e2;border-radius:10px;box-shadow:0 4px 18px rgba(20,20,50,.16)}'
    + '#dixiScope summary{cursor:pointer;padding:6px 12px;list-style:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#dixiScope summary::-webkit-details-marker{display:none}#dixiScope div{padding:0 12px 10px;max-height:40vh;overflow:auto}#dixiScope p{margin:6px 0 0}'
    + 'body:has(#__dixi_thay) #dixiScope:not(.none){bottom:64px}#dixiScope.none{left:0;right:0;bottom:0;max-width:none;border-radius:0;border-width:1px 0 0;background:#fff4e5;color:#7a4a00;padding:10px 16px;text-align:center}'
    + '@media print{#dixiScope{position:static;max-width:none;box-shadow:none;margin:8px 0}#dixiScope summary{white-space:normal}}</style>';
  const names = dimsOf(id), one = dimOf(id) || 'your scope', title = (k: string) => names.find((d: any) => dk(d) === k) || k;
  if (isEmpty(sc)) {
    const lack = Array.isArray(sc) ? [one] : Object.keys(sc).filter((k) => sc[k] && !sc[k].length).map(title);
    return `${css}<div id="dixiScope" class="none" role="status"><b>No rows are assigned to you in this report.</b> It shows rows by ${html(lack.join(' and '))}. Ask the report owner for access.</div>`;
  }
  const ps = (Array.isArray(sc) ? [[one, sc]] : Object.keys(sc).map((k) => [title(k), sc[k]])).filter((x) => x[1] !== null);
  const short = ps.map(([n, v]) => `${html(n)} ${v.length > 3 ? `${html(v.slice(0, 2).join(', '))} +${v.length - 2}` : html(v.join(', '))}`).join(' · ');
  return `${css}<details id="dixiScope"><summary><b>Your data:</b> ${short}</summary><div>The numbers on this page cover these rows only.${ps.map(([n, v]) => `<p><b>${html(n)}</b>: ${html(v.slice(0, 300).join(', '))}${v.length > 300 ? ' …' : ''}</p>`).join('')}</div></details>`;
}
/** The waiting draft was sent by somebody who sees every row of this report. */
function draftFromFull(base: string) {
  const by = ctx.cockpit.approvals ? ctx.cockpit.approvals.senderOf(base) : '';
  return !!by && scopeFor({ email: by } as User, base) === null;
}
const building = new Map();   // view path → Promise
/** Path of a report file holding only the rows of `scope` in period `d`, building it on first request.
 *  Resolves null when the period has no kept data (caller must then refuse — never fall back to the full file). */
function view(id: string, d: any, scope: Scope): Promise<string | null> {
  if (!d || !hasData(id, d)) return Promise.resolve(null);
  // People with view access may open a preview too: one that shows more than the published report waits for the owner.
  if (id !== baseIdOf(id) && weakens(id, pkgDirOf(ctx.REPORTS.find((x: Dict) => x.id === id)))) return Promise.resolve(null);
  // The column that limits the rows is made by the SQL of the draft: «'North' AS region» gives every row to whoever sees North. So the draft of
  // somebody who is limited themselves is opened only by people who see all rows, until it is published.
  if (id !== baseIdOf(id) && !draftFromFull(baseIdOf(id))) return Promise.resolve(null);
  const dir = rlsDir(id, d);
  const meta = metaOf(id, d), values = meta && fit(scope, meta.cfg, id);
  if (!values || !scope) return Promise.resolve(null);   // cannot be filtered by this scope; «everything» is never asked here
  const label = labelOf(sameScope(scope)!, id), asked = JSON.stringify([values, label]);
  // 3 = a file made since letters with accents match in both writings; the files of before may lack rows.
  const key = crypto.createHash('sha256').update(JSON.stringify([asked === asked.normalize('NFD') ? 2 : 3, values, label])).digest('hex').slice(0, 24);
  const out = path.join(dir, 'views', `${key}.html`);
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (building.has(out)) return building.get(out);
  const work = path.join(dir, `w-${crypto.randomBytes(4).toString('hex')}`);
  const heap = ctx.heapOf ? ctx.heapOf(id) : undefined;
  // One place for both steps: with a place each, people would wait twice.
  const p = children.run(children.PAGE, async () => {
    const t0 = Date.now();
    try {
      fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, 'scope.json'), JSON.stringify(values));
      await child([path.join(ctx.ROOT, 'access', 'rls-tool.mjs'), 'filter', path.join(dir, 'data'), path.join(work, 'json'), JSON.stringify(meta.cfg), `@${path.join(work, 'scope.json')}`],
        ctx.childEnv({}, heap), VIEW_TIMEOUT_MS);
      await child(['--import', pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href, path.join(ctx.ROOT, 'reports', 'inject-lean.mjs'), path.join(work, 'json'), '--output', path.join(work, 'out')],
        // Level 6 instead of the build's 9: measured 13.12.2026 on 40 MB of JSON, 0.5 s instead of 3.1 s for a 9 % larger file.
        ctx.childEnv(Object.assign({ BUILDER_TEMPLATE: path.join(dir, 'template.html'), INJECT_GZIP_LEVEL: '6' },
          ctx.cockpit.periodInfo(id, d) ? { DIXI_PERIOD: JSON.stringify(ctx.cockpit.periodInfo(id, d)) } : {}), heap), VIEW_TIMEOUT_MS);
      const built = path.join(work, 'out', 'report.html');
      if (ctx.postProcess) ctx.postProcess(built);
      fs.appendFileSync(built, label);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.renameSync(built, out);
      console.log(`[rls] ${id} ${d}: built view (${scopeText(scope, id)}) in ${Date.now() - t0} ms`);
      return out;
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      building.delete(out);
    }
  });
  building.set(out, p);
  p.catch(() => building.delete(out));                         // refused before it began
  return p;
}

// ── pre-warming ───────────────────────────────────────────────────────────────
// Build the filtered views people will ask for BEFORE they open the report, so nobody waits on a first open.
// Called after a build, after Publish of a preview and after the rules change. One view at a time, in the background;
// failures are only logged (the view is then built on demand, as before).
const WARM_MAX = 30;                 // distinct scopes per call — bounds CPU and disk for reports with many rule mixes
const warmQueue: any[] = [];
let warming = false;
function scopesToWarm(id: string) {
  const base = baseIdOf(id);
  const rules = rulesOf(base);
  const out = new Map();
  const add = (sc: any) => { if (sc) out.set(JSON.stringify(sc), sc); };     // null = all data: served from the period file
  const emails = new Set(rules.filter((g) => g.kieu === 'nguoi').map((g) => g.id));
  for (const p of (ctx.cockpit.visitorList ? ctx.cockpit.visitorList() : [])) emails.add(p.email);
  for (const e of emails) if (ctx.cockpit.canView({ email: e }, base)) add(scopeFor({ email: e }, base));
  // Someone Dixi has not seen yet: the Everyone rules alone, and with each group rule.
  if (dimsOf(base).length > 1) add(limits('', base).scope);
  else {
    const everyone = rules.filter((g) => g.kieu === 'all').reduce((a, g) => a.concat(g.values), []);
    if (!everyone.includes('*')) {
      add([...new Set<any>(everyone)].sort());
      for (const g of rules.filter((x) => x.kieu === 'nhom' && !x.values.includes('*'))) add([...new Set<any>(everyone.concat(g.values))].sort());
    }
  }
  return [...out.values()].slice(0, WARM_MAX);
}
function prewarm(id: string, d: any) {
  if (!d || !isOn(id) || !hasData(id, d)) return 0;
  const list = scopesToWarm(id);
  for (const sc of list) warmQueue.push({ id, d, sc });
  children.background(pumpWarm);
  return list.length;
}
async function pumpWarm() {
  if (warming) return;
  warming = true;
  try {
    while (warmQueue.length) {
      const j = warmQueue.shift();
      try { await view(j.id, j.d, j.sc); } catch (e) { console.log(`[rls] ${j.id} ${j.d}: pre-warm failed: ${e.message}`); }
    }
  } finally { warming = false; }
}

/** MCP: filtered rows of one kept dataset, synchronously. Returns null when the period has no kept data. */
function readFiltered(id: string, d: any, fileName: any, scope: Scope): Dict | null {
  if (!hasData(id, d)) return null;
  const meta = metaOf(id, d), values = meta && fit(scope, meta.cfg, id);
  if (!values) return null;
  const name = String(fileName).replace(/\.json$/i, '');
  const dataDir = path.join(rlsDir(id, d), 'data');
  const names = fs.readdirSync(dataDir).map((x) => (x.endsWith('.gz') ? x.replace(/\.gz$/, '') : `${x}.json`)).sort();
  if (!fileName) return { names };
  const parts = path.join(dataDir, name);
  if (NAME_RE.test(name) && fs.existsSync(path.join(parts, '_pack.json'))) {
    const head = JSON.parse(fs.readFileSync(path.join(parts, '_head.json'), 'utf8')), pk = packOf(id, d, name), rows: any[] = []; let size = 0;
    if (Array.isArray(values) || pk.dims.some((k: string | number) => values[k] === undefined)) return null;
    const fd = fs.openSync(path.join(parts, 'rows.pack'), 'r'), want = sets(values);
    try {
      for (const [t, at, len] of pk.blocks) {
        if (!matches(t, pk.dims, want)) continue;
        const z = Buffer.alloc(len); fs.readSync(fd, z, 0, len, at);
        const buf = zlib.gunzipSync(z, { maxOutputLength: MCP_MAX_JSON }); size += buf.length;
        if (size > MCP_MAX_JSON) throw new Error('the data in your scope is too large to read here');
        for (const r of JSON.parse(buf.toString('utf8'))) rows.push(r);
      }
    } finally { fs.closeSync(fd); }
    return { names, data: head.__array ? rows : Object.assign({}, head, { rows }) };
  }
  if (NAME_RE.test(name) && fs.existsSync(path.join(parts, '_parts.json'))) {
    // Pre-split dataset: read only the pieces of the wanted values.
    const head = JSON.parse(fs.readFileSync(path.join(parts, '_head.json'), 'utf8'));
    const index = JSON.parse(fs.readFileSync(path.join(parts, '_parts.json'), 'utf8'));
    const want = new Set<any>(values);
    let rows: any[] = [], size = 0;
    for (const v of Object.keys(index).sort()) {
      if (!v || !want.has(same(v))) continue;
      const buf = zlib.gunzipSync(fs.readFileSync(path.join(parts, index[v])), { maxOutputLength: MCP_MAX_JSON });
      size += buf.length;
      if (size > MCP_MAX_JSON) throw new Error('the data in your scope is too large to read here');
      rows = rows.concat(JSON.parse(buf.toString('utf8')));
    }
    if (head.__array) return { names, data: rows };
    return { names, data: Object.assign({}, head, { rows }) };
  }
  const f = path.join(dataDir, `${name}.json.gz`);
  if (!fs.existsSync(f)) return { names, missing: true };
  const docu = JSON.parse(zlib.gunzipSync(fs.readFileSync(f), { maxOutputLength: MCP_MAX_JSON }).toString('utf8'));
  if ((meta.cfg.public || []).includes(name)) return { names, data: docu };
  const col = meta.cfg.datasets[name];
  if (typeof col !== 'string') throw new Error(`Dataset ${name} is not declared for row-level security.`);
  const keepV = new Set<any>(values);
  const rows = (Array.isArray(docu) ? docu : docu.rows || []).filter((r: Dict) => r && keepV.has(same(r[col])));
  return { names, data: Array.isArray(docu) ? rows : Object.assign({}, docu, { rows }) };
}

/** How much of the shared table counts for these dimensions, the levels above them included. */
function sharedSummary(ds: any[]) {
  const ks = new Set(ds.flatMap((d: any) => [dk(d), ...scopes.up(d)])), all = scopes.dimNames().filter((d) => ks.has(d.key));
  return { rows: all.reduce((n, d) => n + (d.shared || 0), 0), people: Math.max(0, ...all.map((d) => d.sharedPeople || 0)), above: all.filter((d) => !ds.some((x: any) => dk(x) === d.key)).map((d) => d.name) };
}

// ── API (cockpit, signed in) ──────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_rls.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'rls.client.js')));
    return true;
  }
  if (p !== '/_rls' && p !== '/_rls/try') return false;
  const json = jsonTo(res);
  if (req.method === 'GET') {
    const id = baseIdOf(url.searchParams.get('id'));
    if (!ctx.REPORTS.some((r: Dict) => r.id === id)) { json(404, { error: 'No such report.' }); return true; }
    if (!ctx.cockpit.canOwn(user, id)) { json(403, { error: 'Only the report owner can view row-level security rules.' }); return true; }
    if (p === '/_rls/try') {
      const who = mail(url.searchParams.get('who'));
      if (!/^[^\s@]+@[^\s@]+$/.test(who)) { json(422, { error: 'Enter an email address.' }); return true; }
      json(200, Object.assign(tryAs(id, who), { who }));
      return true;
    }
    const cfg = cfgOf(id), multi = !!cfg && cfg.dimensions.length > 1;
    const periods = (ctx.cockpit.listPeriods(id) || []).map((x: Dict) => ({ date: x.date, ready: hasData(id, x.date) && (!cfg || covers((metaOf(id, x.date) || {} as Dict).cfg, cfg)) }));
    const active = ctx.cockpit.activePeriod(id);
    const m = active ? metaOf(id, active) : null;
    // locked: rules exist but the published package does not declare them — people with a limited scope are refused.
    json(200, { on: !!cfg, locked: !cfg && scopes.ownCount(id) > 0, dimension: cfg ? cfg.dimension : '', dimensions: cfg ? cfg.dimensions : [], datasets: cfg ? cfg.datasets : {}, public: cfg ? cfg.public : [],
      rules: rulesOf(id), beyond: cfg ? scopes.beyond(id, cfg.dimensions) : [], periods,
      // Several dimensions: { region: [...], category: [...] }, and the ones that do not limit a person without a row.
      values: !cfg || !m ? (multi ? {} : []) : multi ? Object.fromEntries(cfg.dimensions.map((d: any) => [dk(d), valuesIn(m, dk(d), cfg)])) : valuesIn(m, dk(cfg.dimension), cfg),
      free: multi ? cfg.dimensions.filter((d: any) => scopes.missing(d) === 'all') : [], without: cfg ? without(id).list : [], groups: ctx.cockpit.listGroups(),
      // Row counts of the published period, per dataset and scope value — older periods (built before 14.12.2026) have none.
      rows: (m && m.rows) || {}, counts: (m && m.counts) || null,
      // What the rules for all reports add for this report's dimension, and whom of the people with access it reaches.
      shared: cfg ? sharedSummary(cfg.dimensions) : null, admin: !!ctx.isAdmin(user) });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 200000).then((b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    const id = baseIdOf(b.id);
    if (!ctx.REPORTS.some((r: Dict) => r.id === id)) return json(404, { error: 'No such report.' });
    if (!ctx.cockpit.canOwn(user, id)) return json(403, { error: 'Only the report owner can change row-level security rules.' });
    if (b.off === true) {
      if (cfgOf(id)) return json(409, { error: 'The published package declares row-level security. Publish a package without it to switch it off.' });
      turnOff(id, user.email);
      return json(200, { ok: true, rules: [] as any[] });
    }
    try {
      const rules = setRules(id, b.rules, user.email);
      console.log(`[rls] ${user.email} saved ${rules.length} scope rule(s) for ${id}`);
      prewarm(id, ctx.cockpit.activePeriod(id));
      if (ctx.note) ctx.note(id, `${user.email} changed row-level security rules (${rules.length} rule${rules.length === 1 ? '' : 's'})`);
      json(200, { ok: true, rules, without: without(id).list });
    } catch (e) { json(422, { error: e.message }); }
  }).catch(failed(json));
  return true;
}

export = { init, checkSpec, cfgFromSpec, cfgOf, isOn, counts: () => scopes.ownCounts(), weakens, weakensText, turnOff, dimOf, dimsOf, dims, changed, scopeFor, isEmpty, scopeText, explain, tryAs, tryAll, audit, rulesOf, setRules, scan, keep, view, prewarm, readFiltered,
  hasData, drop, carry, api };
