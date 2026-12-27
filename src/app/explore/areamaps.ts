// areamaps.ts: the areas behind «Filled map» in Explore. Dixi brings no borders of its own (they change, and people disagree
// about them): an admin uploads a GeoJSON file under Settings → Maps and says which property holds the names of the areas.
//
//   GET  /_maps/list            the maps: names, not shapes (people who can open a model, and admins)
//   GET  /_maps/get?id=         one map with its shapes (the same people)
//   POST /_maps/check           { geo, prop? } → what the file holds, drawn before anything is saved (admins)
//   POST /_maps/save            { id?, name, prop, geo } · { id, name } renames (admins)
//   POST /_maps/delete          { id } (admins)
//
// What is kept is not the file but the shapes: one property as the name, coordinates rounded to what a screen can show, and
// at most MAX_POINTS points, because every page that draws the map loads them and every report carries them. Neighbours keep
// the same border: a point gets its weight once, whichever area it is read from. The shapes and names
// are public geography, open to everyone who can explore (the form says so): which areas have numbers, and which values found
// no area, is worked out in the browser from the rows that person received. A report file names fewer (inject-lean.mjs).

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import { readBody, jsonTo, failed } from '../lib/http-util.js';
import { writeFile } from '../lib/atomic.js';
import filecache = require('../lib/filecache.js');

const MAX_BYTES = 10 * 1024 * 1024, MAX_AREAS = 2000, MAX_POINTS = 20000, MAX_MAPS = 50, MAX_NAME = 200, MAX_STEPS = 3e7;
const fail = (t: string | undefined) => Object.assign(new Error(t), { user: true });
let ctx: any = null;   // { DATA, isAdmin, isGuest, models }
function init(c: any) { ctx = c; }

// ── reading a GeoJSON file ───────────────────────────────────────────────────────────────────────
const nameOf = (f: Dict, prop: any) => { const v = f && f.properties && Object.prototype.hasOwnProperty.call(f.properties, prop) ? f.properties[prop!] : null; return ['string', 'number'].includes(typeof v) ? String(v).replace(/\s+/g, ' ').trim() : ''; };
/** The properties of the areas that could be their names, the likeliest first. */
function propsOf(features: any) {
  const by = new Map();
  for (const f of features) for (const k of Object.keys((f && f.properties) || {}).slice(0, 100)) {
    const v = nameOf(f, k); if (!v || v.length > MAX_NAME) continue;
    const o = by.get(k) || { name: k, filled: 0, values: new Set<any>(), text: false }; o.filled++; o.values.add(v); if (typeof f.properties[k] === 'string' && !/^[\d.,-]+$/.test(v)) o.text = true; by.set(k, o);
  }
  const good = (o: Dict) => (o.filled === features.length ? 4 : 0) + (o.text ? 2 : 0) + o.values.size / features.length + (/name/i.test(o.name) ? 0.5 : 0);
  return [...by.values()].sort((a, b) => good(b) - good(a)).slice(0, 40).map((o) => ({ name: o.name, filled: o.filled, distinct: o.values.size, sample: [...o.values].slice(0, 3) }));
}
const area2 = (r: any) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; };      // above 0: counter-clockwise

/** GeoJSON → { props, prop, features, points, kept, dropped, merged, areas: [{ n, p }] }; anything that would draw a wrong map is refused in words. */
function read(geo: Dict, prop: string | null | undefined) {
  if (!geo || typeof geo !== 'object' || geo.type !== 'FeatureCollection' || !Array.isArray(geo.features)) throw fail(geo && geo.type === 'Topology' ? 'This is a TopoJSON file. Convert it to GeoJSON first.' : 'This is not a GeoJSON file of areas. It must hold a "FeatureCollection".');
  const crs = geo.crs && geo.crs.properties && String(geo.crs.properties.name || '');
  if (crs && !/(CRS84|EPSG:+(4326|4258|4269))$/i.test(crs)) throw fail(`The coordinates of this file use the system ${crs.slice(0, 60)}. Export it with longitude and latitude (WGS 84, EPSG:4326).`);
  const fs0 = geo.features; if (!fs0.length) throw fail('The file holds no areas.');
  if (fs0.length > MAX_AREAS) throw fail(`The file holds ${fs0.length.toLocaleString('en-US')} areas; a map can hold ${MAX_AREAS.toLocaleString('en-US')}. Remove areas, or merge them into larger ones.`);
  const props = propsOf(fs0); if (!props.length) throw fail('The areas of this file have no property with a name.');
  if (prop === undefined || prop === null || prop === '') prop = props[0].name;
  const who = (f: any, i: number) => { const n = nameOf(f, prop); return `Area ${i + 1}${n ? ` ("${n.slice(0, 60)}")` : ''}`; };
  const noName = fs0.filter((f: any) => !nameOf(f, prop)).length;
  if (noName) throw Object.assign(fail(`${noName} of ${fs0.length} areas have no value in "${String(prop).slice(0, 60)}". Select another property.`), { props, prop });
  const byName = new Map(); let points = 0, west = 180, east = -180, west2 = 360, east2 = 0, south = 90, north = -90;
  fs0.forEach((f: Dict, i: any) => {
    const g = f && f.geometry, polys = g && g.type === 'Polygon' ? [g.coordinates] : g && g.type === 'MultiPolygon' ? g.coordinates : null;
    if (!polys || !Array.isArray(polys)) throw fail(`${who(f, i)} is ${g && g.type ? `a ${String(g.type).slice(0, 30)}` : 'without a shape'}. A map takes only areas (Polygon or MultiPolygon).`);
    const n = nameOf(f, prop); if (n.length > MAX_NAME) throw fail(`${who(f, i)}: the name is longer than ${MAX_NAME} characters.`);
    const list: any[] = [];
    for (const rings of polys) {
      if (!Array.isArray(rings) || !rings.length) throw fail(`${who(f, i)}: the shape cannot be read.`);
      const rs = rings.map((r) => {
        if (!Array.isArray(r)) throw fail(`${who(f, i)}: the shape cannot be read.`);
        return r.map((c) => {
          const x = Array.isArray(c) ? c[0] : NaN, y = Array.isArray(c) ? c[1] : NaN; if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) throw fail(`${who(f, i)}: a point of the shape is not a pair of numbers.`);
          if (Math.abs(x) > 180 || Math.abs(y) > 90) throw fail(`${who(f, i)}: the point ${+x.toFixed(3)}, ${+y.toFixed(3)} is not a longitude and a latitude. Export the file with longitude and latitude (WGS 84, EPSG:4326), longitude first.`);
          points++; const x2 = x < 0 ? x + 360 : x; west = Math.min(west, x); east = Math.max(east, x); west2 = Math.min(west2, x2); east2 = Math.max(east2, x2); south = Math.min(south, y); north = Math.max(north, y);
          return [x, y];
        });
      });
      if (rs[0].length) list.push(rs.filter((r) => r.length));      // an empty ring draws nothing; holes without an outline neither
    }
    if (!list.some((rs) => rs[0].length > 3 && Math.abs(area2(rs[0])) > 0)) throw fail(`${who(f, i)} has no shape: its points lie on one line.`);
    byName.set(n, (byName.get(n) || []).concat(list));
  });
  // Areas on both sides of the 180th meridian belong next to each other, not at the two ends of the map. Only when they then fit
  // on half the globe: on a map of the world the cut would go through Greenwich instead, and tear the countries there.
  const over = east - west > 180 && east2 - west2 <= 180; if (over) { west = west2; east = east2; }
  const span = Math.max(east - west, north - south); if (!(span > 0)) throw fail('The shapes of this file have no size.');
  // Steps of a 20,000th of the map or finer: a screen shows two or three thousand.
  const dec = Math.min(7, Math.max(0, Math.ceil(-Math.log10(span / 20000)))), unit = 10 ** dec, at = (c: number[]) => [Math.round(((over && c[0] < 0 ? c[0] + 360 : c[0]) - west) * unit), Math.round((c[1] - south) * unit)], back = (v: number, from: number) => +(v / unit + from).toFixed(dec);
  const areas = [...byName].map(([n, polys]) => ({ n, p: polys.map((rs: any[]) => rs.map((r: any) => {
    // On the coarser grid a dense line steps on one point twice and goes out and back: both are taken away, the same way in both areas.
    const o: any[] = [], same = (a: any[], b: any[]) => a[0] === b[0] && a[1] === b[1];
    for (const c of r) { const q = at(c), n = o.length; if (n && same(o[n - 1], q)) continue; if (n > 1 && same(o[n - 2], q)) o.pop(); else o.push(q); }
    for (;;) { const n = o.length; if (n > 1 && same(o[0], o[n - 1])) o.pop(); else if (n > 2 && same(o[0], o[n - 2])) o.length = n - 2; else if (n > 2 && same(o[1], o[n - 1])) { o.pop(); o.shift(); } else return o; }
  })) }));
  // Too small for this map to have a shape: a speck in its place, so its value is not lost (the drawing makes a dot of it).
  areas.forEach((a) => { if (a.p.some((rs: any[]) => rs[0].length > 2 && area2(rs[0]))) return; const [x, y] = a.p[0][0][0]; a.p = [[[[x, y], [x + 2, y], [x + 2, y + 2], [x, y + 2]]]]; });
  const s = simplify(areas, Math.cos((south + north) / 2 * Math.PI / 180)); let kept = 0;
  const flat = (r: any[], turn: boolean) => { const o: number[] = []; ((area2(r) >= 0) === turn ? r : r.slice().reverse()).forEach((q: any[]) => { o.push(back(q[0], west), back(q[1], south)); kept++; }); return o; };
  const out = areas.map((a) => ({ n: a.n, p: a.p.map((rs: any[]) => rs.map((r: any, i: number) => flat(r, i === 0))) }));
  // Large areas first: a small one inside another is drawn on top of it, also when the file has no hole there.
  const box = (a: Dict) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; a.p.forEach((rs: any) => { for (let i = 0; i < rs[0].length; i += 2) { x0 = Math.min(x0, rs[0][i]); x1 = Math.max(x1, rs[0][i]); y0 = Math.min(y0, rs[0][i + 1]); y1 = Math.max(y1, rs[0][i + 1]); } }); return (x1 - x0) * (y1 - y0); };
  const size = new Map(out.map((a) => [a, box(a)])); out.sort((a, b) => size.get(b)! - size.get(a)!);
  return { props, prop, features: fs0.length, points, kept, dropped: s.dropped, merged: fs0.length - byName.size, areas: out };
}

/** Fewer points, in place. Each point weighs the distance by which the line would move without it (Douglas–Peucker), measured
 *  once per stretch between two junctions, so the border two areas share stays one border. Then the lightest go. */
function simplify(areas: any[], cos: number) {
  const rings: any[] = []; let total = 0; areas.forEach((a: Dict) => a.p.forEach((rs: any[]) => rs.forEach((r: any) => { rings.push(r); total += r.length; })));
  if (total <= MAX_POINTS) {                                      // all stay; only holes and islets without a size go
    let gone = 0; const real = (r: any) => r.length > 2 && area2(r);
    for (const a of areas) a.p = a.p.filter((rs: any[]) => (real(rs[0]) ? true : (gone++, false))).map((rs: any[]) => [rs[0]].concat(rs.slice(1).filter(real)));
    return { dropped: gone };
  }
  // Every point once, with a number, whichever areas it belongs to: K its place in one order, X and Y where it is.
  const idOf = new Map(), K = new Float64Array(total), X = new Float64Array(total), Y = new Float64Array(total), at = new Map(); let count = 0;
  for (const r of rings) at.set(r, Int32Array.from(r as number[][], (q) => { const k = q[0] * 1e6 + q[1]; let i = idOf.get(k); if (i === undefined) { idOf.set(k, i = count++); K[i] = k; X[i] = q[0] * cos; Y[i] = q[1]; } return i; }));
  const near = new Int32Array(2 * count).fill(-1), meet = new Uint8Array(count), weight = new Float64Array(count).fill(-1);      // -1: not measured yet
  for (const r of rings) if (r.length > 2) { const o = at.get(r); for (let i = 0; i < o.length; i++) {
    const p = o[(i || o.length) - 1], n = o[(i + 1) % o.length], a = Math.min(p, n), b = Math.max(p, n), k = 2 * o[i];
    if (near[k] < 0) { near[k] = a; near[k + 1] = b; } else if (near[k] !== a || near[k + 1] !== b) meet[o[i]] = 1;      // lines meet here
  } }
  // About n · log n steps, for a staircase or a zigzag too because of the middle below. The limit is for what nobody thought of:
  // n² steps would hold the server for minutes.
  let steps = 0;
  const stretch = (o: any) => {                                      // its two ends stay; read from the same end whichever area it came from
    const a = K[o[0]], b = K[o[o.length - 1]]; if (a > b || (a === b && o.length > 2 && K[o[1]] > K[o[o.length - 2]])) o.reverse();
    const x = Float64Array.from(o as number[], (i) => X[i]), y = Float64Array.from(o as number[], (i) => Y[i]), D = new Float64Array(o.length), todo = [[0, o.length - 1, Infinity]];
    while (todo.length) {
      const [i, j, cap] = todo.pop()!; if (j - i < 2) continue;
      if ((steps += j - i) > MAX_STEPS) throw fail(`The lines of this file are too jagged to be reduced to ${MAX_POINTS.toLocaleString('en-US')} points here. Simplify the file first, in the program it comes from.`);
      const ax = x[i], ay = y[i], dx = x[j] - ax, dy = y[j] - ay, ll = dx * dx + dy * dy; let far = 0, m = (i + j) >> 1;
      for (let k = i + 1; k < j; k++) { const px = x[k] - ax, py = y[k] - ay; let t = ll ? (px * dx + py * dy) / ll : 0; if (t < 0) t = 0; else if (t > 1) t = 1; const ex = px - t * dx, ey = py - t * dy, d = D[k] = ex * ex + ey * ey; if (d > far) far = d; }
      for (let s = 0, c = m; ; s++) { if (c - s > i && D[c - s] >= 0.98 * far) { m = c - s; break; } if (c + s < j && D[c + s] >= 0.98 * far) { m = c + s; break; } }      // of points equally far, the middle one
      const w = Math.min(cap, D[m]); weight[o[m]] = w; todo.push([i, m, w], [m, j, w]);
    }
  };
  for (const r of rings) {
    if (r.length < 3) continue;
    const o = at.get(r); let ends: any[] = []; o.forEach((p: number, i: any) => { if (meet[p]) ends.push(i); });
    if (!ends.length) {                                          // a closed line nobody else meets: its lowest point and the one furthest from it
      let a = 0, b = 0, d = -1; o.forEach((p: number, i: number) => { if (K[p] < K[o[a]]) a = i; }); o.forEach((p: number, i: number) => { const x = (X[p] - X[o[a]]) ** 2 + (Y[p] - Y[o[a]]) ** 2; if (x > d || (x === d && K[p] < K[o[b]])) { d = x; b = i; } }); ends = [a, b].sort((x, y) => x - y);
    }
    ends.forEach((i) => { weight[o[i]] = Infinity; });
    ends.forEach((i, n) => {
      const j = ends[(n + 1) % ends.length], line: any[] = []; for (let k = i; ; k = (k + 1) % o.length) { line.push(o[k]); if (k === j && line.length > 1) break; }
      if (line.length > 2 && weight[line[1]] < 0) stretch(line);
    });
  }
  const all = new Float64Array(total); let n = 0; rings.forEach((r) => { if (r.length > 2) at.get(r).forEach((p: number) => { all[n++] = weight[p]; }); });
  const least = n > MAX_POINTS ? all.subarray(0, n).sort()[n - 1 - MAX_POINTS] : -1; let dropped = 0;
  if (least === Infinity) throw fail(`The borders of this file meet in more than ${MAX_POINTS.toLocaleString('en-US')} points. Use a file with fewer areas or less detail.`);
  for (const a of areas) {
    let main: any = null, most = -1; a.p.forEach((rs: any[]) => { const s = Math.abs(area2(rs[0])); if (rs[0].length > 2 && s > most) { most = s; main = rs[0]; } });
    const less = (r: any[]) => { const w = at.get(r), o = r.filter((q: any, i: number) => weight[w[i]] > least); return o.length > 2 && area2(o) ? o : r === main ? (r.length < 5 ? r : r.map((q: any, i: number) => [weight[w[i]], i]).sort((x: number[], y: number[]) => y[0] - x[0]).slice(0, 4).map((x: any[]) => x[1]).sort((x: number, y: number) => x - y).map((i: number) => r[i])) : null; };
    a.p = a.p.map((rs: any[]) => { const o = less(rs[0]); if (!o) { dropped++; return null; } return [o].concat(rs.slice(1).map(less).filter(Boolean)); }).filter(Boolean);
  }
  return { dropped };
}

// ── the maps of this installation ────────────────────────────────────────────────────────────────
const dir = () => path.join(ctx.DATA, 'maps');
const okId = (id: string | null) => /^g[a-f0-9]{10}$/.test(String(id || ''));
const get = (id: string | null) => (okId(id) ? filecache.json(path.join(dir(), id + '.json')) : null);
const head = (m: Dict) => ({ id: m.id, name: m.name, prop: m.prop, areas: m.areas.length, points: m.points, updated: m.updated });
function list() {
  let fl: any[] = []; try { fl = fs.readdirSync(dir()); } catch { /* none yet */ }
  return fl.filter((f) => /^g[a-f0-9]{10}\.json$/.test(f)).map((f) => get(f.slice(0, -5))).filter(Boolean).map(head).sort((a, b) => a.name.localeCompare(b.name));
}
function save(b: Dict, by: string) {
  const old = b.id ? get(b.id) : null; if (b.id && !old) throw fail('This map no longer exists.');
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80); if (!name) throw fail('Enter a name for the map.');
  const all = list(); if (all.some((m) => m.name.toLowerCase() === name.toLowerCase() && m.id !== b.id)) throw fail(`There is already a map named "${name}".`);
  if (!old && all.length >= MAX_MAPS) throw fail(`At most ${MAX_MAPS} maps. Delete one first.`);
  let m;
  if (b.geo) { const r = read(b.geo, b.prop); m = { prop: r.prop, points: r.kept, areas: r.areas }; } else if (old) m = { prop: old.prop, points: old.points, areas: old.areas }; else throw fail('Choose a GeoJSON file.');
  m = Object.assign({ id: old ? old.id : 'g' + crypto.randomBytes(5).toString('hex'), name, updated: Date.now(), by }, m);
  writeFile(path.join(dir(), m.id + '.json'), JSON.stringify(m));
  return m;
}
/** What a page needs to draw it: in Explore and dashboards from here, in a report from the report's own file. */
const shapes = (m: Dict) => ({ id: m.id, name: m.name, updated: m.updated, areas: m.areas });

function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname, json = jsonTo(res);
  if (p === '/_maps.client.js' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(__dirname, 'areamaps.client.js'))); return true; }
  if (!p.startsWith('/_maps/')) return false;
  const what = p.slice(7), admin = !!user && ctx.isAdmin(user) && !ctx.isGuest(user);
  if (!user || !user.email) { json(403, { error: 'Sign in to use maps.' }); return true; }
  if (what === 'list' || what === 'get') {
    if (req.method !== 'GET') { json(405, { error: 'Method not allowed.' }); return true; }
    if (!admin && !ctx.models.list(user)) { json(403, { error: 'Maps are for people who can open a model. Ask the owner of a model to share it with you.' }); return true; }
    if (what === 'list') { json(200, { maps: list(), admin }); return true; }
    const m = get(url.searchParams.get('id')); if (m) json(200, shapes(m)); else json(404, { error: 'This map was deleted.' });
    return true;
  }
  if (!['check', 'save', 'delete'].includes(what)) { json(404, { error: 'not found' }); return true; }
  if (!admin) { json(403, { error: 'Only admins can change maps.' }); return true; }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  const big = `The file is larger than ${MAX_BYTES / 1048576} MB. Use one with less detail: a map keeps at most ${MAX_POINTS.toLocaleString('en-US')} points.`;
  if (Number(req.headers['content-length']) > MAX_BYTES + 2000) { json(413, { error: big }); return true; }
  readBody(req, MAX_BYTES + 2000).then((b) => {
    if (!b) return json(400, { error: 'This file is not valid JSON.' });
    try {
      if (what === 'check') return json(200, read(b.geo, b.prop));
      if (what === 'delete') { const m = get(b.id); if (!m) throw fail('This map no longer exists.'); fs.unlinkSync(path.join(dir(), m.id + '.json')); return json(200, { ok: true, maps: list() }); }
      const m = save(b, String(user.email || '')); return json(200, { ok: true, map: head(m), maps: list() });
    } catch (e) { if (!e.user) console.log(`[maps] ${what}: ${e.message}`); return json(422, { error: e.user ? e.message : 'The file could not be read as a map.', props: e.props, prop: e.prop }); }
  }).catch(failed(json));
  return true;
}

export { init, api, get, list, read, shapes, MAX_POINTS };
