// bought.ts — Library → ＋ Add → Report → «Add a template I bought» (usedixi.com/templates). Admins only.
//
//   GET  /_bought/list            { items: [{ order, name, to, author, version, kind, target, by, at }] }
//   POST /_bought/add    { email, code }      exchange the code of the order for a key, and bring the template in
//   POST /_bought/update { order }            is there a newer version? It is kept beside what people use, never over it
//   POST /_bought/release { order }           give the place back; what is here stays
//
// The promise (docs/customer/use-a-template.md): this installation calls usedixi.com for a template only when an admin presses one of these
// buttons. It sends the e-mail address and the code, later the order number and its key. Nothing about the installation, its people or its
// data. DIXI_TEMPLATE_SOURCE=off takes the whole thing away. One fixed address, no redirects, and an answer has a size limit.
//
// What comes back was written by a stranger and goes the way of everything else from outside: a layout through dashboards.saveVersion(), an HTML
// report through receivePackage() as a draft that somebody reviews and publishes, and then runs in the sandbox of reports.
// The key is encrypted with DIXI_SECRET_KEY (connectors.ts). DATA/bought-templates.json.
import type { Dict, Req, Res, User } from '../types/core.js';
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import LIC = require('../lib/template-license.js');
import { readBody, jsonTo, failed, mail } from '../lib/http-util.js';

const SET = String(process.env.DIXI_TEMPLATE_SOURCE || '').trim();
const SOURCE = process.env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:\d+\//.test(SET) ? SET : 'https://usedixi.com/templates/api/';
/** Off by choice, and on usedixi.com itself, where a buyer opens the template from the order. */
const ON = !/^(off|0|false)$/i.test(SET) && !process.env.DIXI_TEMPLATES_URL;
const MAX = 16 * 1048576;                       // of the answer: 5 MB of HTML grows when it is written as JSON

let ctx: any = null;                            // { DATA, isAdmin, dashboards, receivePackage, draftRefused, codeInUse, connectors }
const file = () => path.join(ctx.DATA, 'bought-templates.json');
let book: Dict[] = [];
function init(c: Dict) { ctx = c; const b = ledger.load(file()); book = Array.isArray(b) ? b : []; }
const save = () => ledger.save(file(), JSON.stringify(book, null, 1), { mode: 0o600 });
const offered = (user: User) => ON && !!ctx && ctx.isAdmin(user);
const bad = (m: string, status?: number) => Object.assign(new Error(m), { status: status || 400 });

async function ask(p: string, o: { body?: Dict; key?: string }): Promise<Dict> {
  let r: Response;
  try {
    r = await fetch(SOURCE + p, { method: o.body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(60000), body: o.body ? JSON.stringify(o.body) : undefined,
      headers: { accept: 'application/json', ...(o.body && { 'content-type': 'application/json' }), ...(o.key && { authorization: 'Bearer ' + o.key }) } });
  } catch { throw bad('usedixi.com does not answer. Check that this server may open https://usedixi.com, then try again.', 502); }
  const parts: Uint8Array[] = []; let n = 0;
  for await (const c of r.body as any) { n += c.length; if (n > MAX) throw bad('The answer of usedixi.com is too large.', 502); parts.push(c); }
  let j: any; try { j = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { j = null; }
  if (!r.ok || !j || typeof j !== 'object') throw bad(j && typeof j.error === 'string' ? j.error.slice(0, 400) : `usedixi.com answered with an error (${r.status}).`, r.status === 429 ? 429 : 502);
  return j;
}

const view = (x: Dict) => ({ order: x.order, name: x.name, to: x.to, author: x.author, version: x.version, kind: x.kind, target: x.target ? targetOf(x) : null, by: x.by, at: x.at });
/** Where it is here: { code, open } · null when somebody deleted it. */
function targetOf(x: Dict) {
  if (x.kind === 'html') return ctx.known(x.target) ? { code: String(x.target).toUpperCase(), open: '#drafts' } : null;
  const d = ctx.dashboards.find(x.target); return d ? { code: d.code, open: 'builder/?id=' + d.id } : null;
}
/** A free code for an HTML report, from the name of the template. */
function freeCode(user: User, slug: string) {
  const base = (String(slug).replace(/[^a-z0-9-]/g, '').slice(0, 26).replace(/^-+|-+$/g, '') || 'template');
  for (let i = 1; i < 200; i++) { const id = i === 1 ? base : `${base}-${i}`; if (!ctx.codeInUse(id) && !ctx.draftRefused(user, id) && !ctx.known(id)) return id; }
  throw bad('No free code for this template.');
}
/** Put what came into this Dixi, next to what people use. → a sentence for the admin. */
function keep(user: User, x: Dict, g: Dict): string {
  const note = `Bought on usedixi.com, order ${x.order}, version ${Number(g.version)}`;
  const license = g.kind === 'html' ? LIC.inHtml(g.html) : LIC.verify((g.layout || {} as Dict).license);
  if (!license || license.order !== x.order) throw bad('This template has no valid licence from usedixi.com, so it was not added. Write to support@usedixi.com.', 502);
  let done = '';
  if (g.kind === 'html') {
    const first = !x.target || !targetOf(x), id = first ? freeCode(user, g.slug) : x.target;
    const spec = { title: x.name, type: 'app', queries: [] as Dict[], builder: 'builder/app.html', note };
    const r = ctx.receivePackage(id, [{ path: 'spec.json', content: JSON.stringify(spec, null, 2) }, { path: 'builder/app.html', content: pageOf(String(g.html)) }], { by: user!.email, title: x.name, note });
    if (r.error) throw bad(r.error);
    x.target = id; done = `${first ? 'Added' : `Version ${g.version} came in`} as a draft: ${id.toUpperCase()}. Review it in the Library, under Drafts, then publish it. Its numbers are examples.`;
  } else {
    const old = x.target && ctx.dashboards.find(x.target), r = ctx.dashboards.saveVersion(user, old ? old.id : null, g.layout, note, !!old);
    if (r.error) throw bad(r.error);
    x.target = r.d.id; done = old ? `Version ${g.version} is saved as ${r.d.code} v${r.n}. People still see the version you use now: compare them in Version history.` : `Added as ${r.d.code}: open it in Dashboard builder and choose your own data for each chart.`;
  }
  x.version = Number(g.version); return done;
}
/** Dixi puts its own lines into the head of a page; a page may leave these tags out, which a browser forgives. */
function pageOf(s: string) {
  if (!/<\/head>/i.test(s)) { const m = /<body[\s>]/i.exec(s); s = m ? s.slice(0, m.index) + '</head>' + s.slice(m.index) : s.replace(/^(\s*<!doctype[^>]*>)?/i, '$1<head></head>'); }
  return /<\/body>/i.test(s) ? s : s + '</body>';
}

const find = (order: any) => { const x = book.find((y) => y.order === String(order || '')); if (!x) throw bad('This order is not linked here.', 404); return x; };
let busy = false;                               // one at a time: a code works once, and two presses would use two places
async function act(user: User, what: string, b: Dict): Promise<Dict> {
  if (what === 'add') {
    const email = mail(b.email), code = String(b.code || '').trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || !code) throw bad('Enter the e-mail address you bought with, and the code from the order.');
    if (!process.env.DIXI_SECRET_KEY) throw bad('Set DIXI_SECRET_KEY in .env first (for example: openssl rand -hex 32) and restart Dixi. The key of the order is kept encrypted with it.');
    const g = await ask('redeem', { body: { email, code: code.slice(0, 60) } });
    if (!/^T-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(String(g.order)) || !/^dxt_[A-Za-z0-9_-]{40,60}$/.test(String(g.key))) throw bad('usedixi.com answered with something this version of Dixi does not know. Update Dixi, then try again.', 502);
    // Kept before the template is put in place: the code is used up, and with the key a second try needs no new one.
    const old = book.find((y) => y.order === g.order), x: Dict = Object.assign(old || {}, { order: g.order, name: String(g.name || '').slice(0, 120) || g.order, to: String(g.to || '').slice(0, 80), author: String(g.author || '').slice(0, 80), kind: g.kind === 'html' ? 'html' : 'layout', version: 0, key: ctx.connectors.encrypt({ key: g.key }), by: user!.email, at: Date.now() });
    if (!old) book.push(x); save();
    const done = keep(user, x, g); save(); console.log(`[bought] ${user!.email} added ${x.order}`); return { ok: true, message: done, item: view(x) };
  }
  const x = find(b.order);
  if (what === 'update') {
    const g = await ask(`pull?order=${x.order}&have=${x.target && targetOf(x) ? Number(x.version) || 0 : 0}`, { key: ctx.connectors.decrypt(x.key).key });
    if (g.same) return { ok: true, message: `You have the latest version (${x.version}).`, item: view(x) };
    const done = keep(user, x, g); save(); console.log(`[bought] ${user!.email} fetched ${x.order} version ${x.version}`); return { ok: true, message: done, item: view(x) };
  }
  // Release: an order that is closed or gone over there cannot answer, and must not stay here for that.
  let told = true; try { await ask('leave', { body: { order: x.order }, key: ctx.connectors.decrypt(x.key).key }); } catch (e) { if (e.status === 502 && /does not answer/.test(e.message)) throw e; told = false; }
  book = book.filter((y) => y !== x); save(); console.log(`[bought] ${user!.email} released ${x.order}`);
  return { ok: true, message: told ? 'Released. What is here stays and keeps working.' : 'Removed here. usedixi.com did not know this installation any more.' };
}

function api(req: Req, res: Res, url: URL, user: User): boolean {
  const m = /^\/_bought\/(list|add|update|release)$/.exec(url.pathname); if (!m) return false;
  const json = jsonTo(res);
  if (!offered(user)) { json(ON ? 403 : 404, { error: ON ? 'Only an admin can add a template.' : 'Not available on this installation.' }); return true; }
  if (m[1] === 'list') { if (req.method !== 'GET') json(405, { error: 'GET only.' }); else json(200, { items: book.map(view) }); return true; }
  if (req.method !== 'POST') { json(405, { error: 'POST only.' }); return true; }
  readBody(req, 4096).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid request.' });
    if (busy) return json(409, { error: 'Another template is being fetched. Try again in a moment.' });
    busy = true; try { json(200, await act(user, m[1], b)); } finally { busy = false; }
  }).catch(failed(json));
  return true;
}

export = { init, api, offered };
