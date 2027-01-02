// design.ts — DESIGN.md: how the reports of an organization look, in one file an AI reads before it builds a page.
//
// The form is the one many AI tools share: a head between two lines of --- with named colors, letters, corners and spaces, then the
// rules in words. An admin keeps one in Settings → Branding (branding.ts stores it), made by hand, taken from somewhere, or started
// from a look of Dixi (write). Two things use it:
//   the AI        reads the whole text through get_design (ai/mcp.ts) when it builds a page of its own
//   Dixi itself   draws dashboards and declared pages in it: theme «company» (viz/style.ts, firm), from the colors in the head (read)
//
// The text may come from the internet. It says how a page LOOKS and nothing else: it is handed on as data, no address in it is ever
// opened, and only colors written as #rrggbb leave it for a style sheet.

import type { Dict } from '../types/core.js';
import STYLE = require('../viz/style.js');
import L = require('../query/look.js');

const MAX = 64 * 1024;                       // characters of a file
const LOOKS = STYLE.LOOKS;
/** What a color may be called in the head, the first that is there counts. A dark one has «-dark» after it or «dark-» before it. */
const NAMES: Dict<string[]> = {
  bg: ['background', 'bg', 'canvas', 'page', 'surface-page'],
  card: ['card', 'surface', 'surface-card', 'panel', 'surface-1', 'canvas'],
  line: ['border', 'line', 'hairline', 'outline', 'divider', 'outline-variant'],
  text: ['text', 'ink', 'foreground', 'on-surface', 'on-background', 'text-primary', 'body'],
  muted: ['text-muted', 'muted', 'ink-muted', 'text-secondary', 'on-surface-variant', 'mute', 'secondary-text', 'body'],
  brand: ['primary', 'brand', 'accent', 'brand-primary'],
};
const CHART = /^(?:chart|data|series)-?([1-9])$/;

/** The colors in the head of the file, { name: '#rrggbb' } in small letters with «-» between the words. Only the few forms such a head has. */
function colors(text: string): Dict<string> {
  const head = /^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text), raw: Dict<string> = {}, out: Dict<string> = {};
  if (!head) return out;
  let inside = -1, block = '';
  for (const line of head[1].split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const m = /^(\s*)(["']?)([A-Za-z0-9_ .-]{1,60})\2\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const deep = m[1].length, key = m[3].trim().toLowerCase().replace(/[ _.]+/g, '-');
    if (inside < 0 || deep <= inside) { if (/^colou?rs$/.test(key)) { inside = deep; block = ''; } else inside = -1; continue; }
    const v = m[4].replace(/^(["'])(.*?)\1.*$/, '$2').replace(/\s+#\s.*$/, '').trim();
    if (!v) { block = key === 'dark' || key === 'light' ? key : ''; continue; }                         // colors: dark: background: "#…"
    if (Object.keys(raw).length < 400) raw[block === 'dark' ? key + '-dark' : key] = v;
  }
  const value = (v: string, n: number): string => { const ref = /^\{(?:colou?rs\.)?([^}]+)\}$/.exec(v); return ref ? (n > 4 ? '' : value(raw[ref[1].trim().toLowerCase().replace(/[ _.]+/g, '-')] || '', n + 1)) : L.hex(v.startsWith('#') ? v : ''); };
  for (const k of Object.keys(raw)) { const c = value(raw[k], 0); if (c) out[k.replace(/^dark-(.+)$/, '$1-dark')] = c; }
  return out;
}

interface Design { brand: Dict | null; notes: string[]; problems: string[] }
/** What Dixi can draw with: { brand } as viz/style.ts «firm» reads it, or null when the head has no color for it. notes: what was found
 *  and what was not, problems: what an admin should look at. Both are sentences for the page and for an AI. */
function read(text: string): Design {
  const c = colors(text), notes: string[] = [], problems: string[] = [], find = (k: string, dark: boolean) => NAMES[k].map((n) => c[n + (dark ? '-dark' : '')]).find(Boolean) || '';
  const has = Object.keys(c).length, charts: string[] = [], brand = find('brand', false);
  for (const k of Object.keys(c)) { const m = CHART.exec(k); if (m) charts[Number(m[1]) - 1] = c[k]; }
  const given = charts.filter(Boolean).slice(0, 6);
  if (!has) { notes.push('The file has no head with named colors (colors: between two lines of ---). An AI reads it all the same. Dashboards and pages drawn by Dixi cannot use it yet.'); return { brand: null, notes, problems }; }
  const ground = (dark: boolean) => {
    const bg = find('bg', dark), card = find('card', dark) || bg, t = find('text', dark), muted = find('muted', dark) || t, line = find('line', dark) || (card && t ? STYLE.mix(card, t, 0.14) : '');
    return bg && card && t ? { bg, card, line, text: t, muted } : null;
  };
  const check = (g: Dict<string> | null, dark: boolean) => {
    const side = dark ? 'dark' : 'light'; if (!g) return null;
    // Chart colors are made for white and for nearly black cards (query/look.ts). On a card between the two some of them would not be seen.
    if (L.contrast(g.card, dark ? '#000000' : '#ffffff') > 1.6) { problems.push(`The ${side} card color ${g.card} is not ${dark ? 'dark' : 'light'} enough for charts, so the ${side} page keeps the background of Dixi.`); return null; }
    if (L.contrast(g.text, g.card) < 4.5 || L.contrast(g.text, g.bg) < 4.5) { problems.push(`The ${side} text color ${g.text} is hard to read on ${g.card}, so the ${side} page keeps the background of Dixi.`); return null; }
    if (L.contrast(g.muted, g.card) < 4.5 || L.contrast(g.muted, g.bg) < 4.5) { problems.push(`The ${side} muted text ${g.muted} is hard to read on ${g.card}. Dixi uses the text color instead.`); g.muted = STYLE.mix(g.text, g.card, 0.16); if (L.contrast(g.muted, g.card) < 4.5 || L.contrast(g.muted, g.bg) < 4.5) g.muted = g.text; }
    return g;
  };
  // A brand that is dark to begin with names its dark page «background»: then that is the dark one, and the light one is missing.
  let day = ground(false), night = ground(true);
  if (day && !night && L.contrast(day.card, '#000000') <= 1.6) { night = day; day = null; }
  const light = check(day, false), dark = check(night, true), color = given[0] || brand;
  if (color) notes.push(given.length > 1 ? `${given.length} chart colors.${given.length < 6 ? ' Dixi adds the others.' : ''}` : `Main color ${color}. The file names no chart colors (chart-1 to chart-6), so Dixi chooses ones that fit.`);
  else problems.push('The file names no main color (primary) and no chart colors (chart-1 to chart-6), so the charts keep their colors.');
  if (given.length > 1) {
    const close = given.flatMap((a, i) => given.slice(i + 1).map((b) => [a, b])).filter(([a, b]) => STYLE.apart(a, b) < 8);
    if (close.length) problems.push(`A color-blind reader cannot tell these chart colors apart: ${close.slice(0, 3).map((p) => p.join(' and ')).join(', ')}.`); else notes.push('The chart colors are easy to tell apart for color-blind readers.');
    const pale = given.filter((x) => L.hard(x)); if (pale.length) problems.push(`Hard to see on a card: ${pale.join(', ')}. Dixi draws the nearest shade that reads well.`);
  }
  if (light) notes.push('Background, cards and text for a light page.'); else if (!day) notes.push('No light background, card and text color found. The light page keeps the one of Dixi.');
  if (dark) notes.push('Background, cards and text for a dark page.'); else if (!night) notes.push('No dark background, card and text color found (names ending in -dark). The dark page keeps the one of Dixi.');
  return { brand: color || light || dark ? { color, charts: given, light, dark } : null, notes, problems };
}

/** Is this a file to keep? → the text as it is stored. Throws what to do. */
function clean(text: any): string {
  if (typeof text !== 'string') throw new Error('DESIGN.md must be a text file.');
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!t) throw new Error('The file is empty.');
  if (t.length > MAX) throw new Error(`The file has ${Math.round(t.length / 1024)} KB. ${MAX / 1024} KB is the most: keep the colors and the rules, and leave out long examples.`);
  // eslint-disable-next-line no-control-regex -- the point of the check
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)) throw new Error('This is not a text file. Upload a DESIGN.md.');
  if (/^\s*(?:<!doctype|<html|<\?xml|%PDF)/i.test(t)) throw new Error('This is a web page, not a DESIGN.md. Download the .md file itself.');
  return t + '\n';
}

/** A look of Dixi, or the brand color of an organization, written as a DESIGN.md: to start from, and for an AI when there is no file. */
function write(look: string, o: { name?: string; brand?: string } = {}): string {
  const own = look === 'company', theme = own ? { look } : LOOKS[look] ? { look } : { look: 'dixi' }, id = own ? 'dixi' : theme.look, f = STYLE.firm(o.brand);
  const name = own ? (o.name || 'Our organization') : LOOKS[id].name, six = STYLE.palette(theme, o.brand), l = STYLE.ground(look, 'light', f), d = STYLE.ground(look, 'dark', f), main = L.readable(six[0][0], 3);
  const S = STYLE.SIGNS, on = L.contrast(main, '#ffffff') >= 3.5 ? '#ffffff' : '#16123f', safe = six.every((a: [string, string], i: number) => six.slice(i + 1).every((b: [string, string]) => STYLE.apart(a[0], b[0]) >= 8));
  const put = (k: string, v: string) => `  ${k}: "${v}"`;
  return [
    '---', 'version: "1.0"', `name: ${JSON.stringify(name + ' reports')}`, `description: ${JSON.stringify(own ? `How the reports of ${name} look, in light and in dark` : LOOKS[id].for)}`,
    'colors:', put('primary', main), put('on-primary', on),
    put('background', l.bg), put('card', l.card), put('border', l.line), put('text', l.text), put('text-muted', l.muted),
    put('background-dark', d.bg), put('card-dark', d.card), put('border-dark', d.line), put('text-dark', d.text), put('text-muted-dark', d.muted),
    ...six.map((c: [string, string], i: number) => put(`chart-${i + 1}`, c[0])),
    put('good', S.light[0]), put('bad', S.light[1]), put('good-dark', S.dark[0]), put('bad-dark', S.dark[1]),
    'typography:', '  title: { fontFamily: "system-ui, Segoe UI, Roboto, sans-serif", fontSize: 20px, fontWeight: 750 }', '  card-title: { fontSize: 14px, fontWeight: 650 }', '  figure: { fontSize: 28px, fontWeight: 700 }', '  body: { fontSize: 14px, lineHeight: 1.45 }', '  label: { fontSize: 12px }',
    'rounded:', '  card: 12px', '  button: 999px', '  bar: 4px', 'spacing:', '  gap: 12px', '  card: 14px', '  page: 16px', '---', '',
    `# ${name} reports`, '',
    '## Overview', '', 'Reports for people who decide from numbers. The number comes first, the decoration last: quiet cards on a plain background, one main color, and color in a chart only where it means something.', '',
    '## Colors', '',
    `- **Primary** \`${main}\` marks one thing at a time: the series that matters, the chosen tab, a link.`,
    '- **Chart colors** `chart-1` to `chart-6` are given out in this order, and a value keeps its color in every chart and after every filter. A seventh value joins a grey "Other".',
    ...(safe ? ['- **Easy to tell apart for color-blind readers:** every two of the six chart colors differ for red, green and blue color blindness. Keep the set as it is; a color that is changed needs to be checked again.'] : ['- Neighbors among the chart colors differ for color-blind readers too. Put a name or a value beside a color, never the color alone.']),
    '- **Good and bad** are green and red in every chart, always with a sign or an arrow beside them, and are never used for a series.',
    '- **Dark** is a page of its own: the names ending in `-dark`, not the light page turned around. The chart colors are seen on both.', '',
    '```css', `:root{color-scheme:light;--bg:${l.bg};--card:${l.card};--line:${l.line};--text:${l.text};--muted:${l.muted};--primary:${main};--on-primary:${on};--good:${S.light[0]};--bad:${S.light[1]};`,
    `  ${six.map((c: [string, string], i: number) => `--chart-${i + 1}:${c[0]}`).join(';')}}`,
    `@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:${d.bg};--card:${d.card};--line:${d.line};--text:${d.text};--muted:${d.muted};--good:${S.dark[0]};--bad:${S.dark[1]}}}`, '```', '',
    '## Typography', '', 'The letters that are on the computer of the reader: `system-ui, "Segoe UI", Roboto, sans-serif`. Nothing is loaded from another address, and nothing is smaller than 12 px. Numbers in tables and key figures use `font-variant-numeric: tabular-nums`.', '',
    '## Layout', '', '12 columns, 12 px between the cards, at most 1440 px wide. 6 columns on a tablet, 2 on a phone. 3 to 6 key figures first, then the main trend, then the breakdowns, then the table. Every row is full.', '',
    '## Elevation & Depth', '', 'Flat. A card has a thin line around it and no shadow; only a tooltip or an open menu has one.', '',
    '## Shapes', '', 'Cards 12 px, bars 4 px where the value ends and square where they start, filters and buttons round.', '',
    '## Components', '',
    '- **Key figure:** title, number, change with an arrow and the period it is compared with, a small line of the last 12 periods.',
    '- **Line:** 2 px, the earlier period dashed in a muted color. **Bar:** at most 24 px thick, axis from zero. **Donut:** 2 to 6 parts.',
    '- **Table:** numbers to the right, one line between rows, the header stays in view.',
    '- **Tooltip:** on hover and on tap, with the exact number.', '',
    "## Do's and Don'ts", '',
    '- Do give a chart a title that says what it shows, with the unit.', '- Do write the name beside the line or the part when there is room, and a legend when there is not.',
    "- Don't use two value axes in one chart, a 3D effect, a gradient or a picture behind numbers.", "- Don't color bars of one series differently.", "- Don't use red or green for anything but bad and good.", '',
  ].join('\n');
}

export = { MAX, colors, read, clean, write };
