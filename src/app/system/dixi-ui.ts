// dixi-ui.ts — shared CSS for admin pages running INSIDE the cockpit frame (Connections,
// Telegram). Same color variables as the cockpit page (cockpit-ui/), with the brand kit's theme.css layered on top, so the
// child page looks seamless with the left menu around it.

// The brand layer (kit theme.css + Settings → Branding colours) is read per page, so a saved colour shows at once.

import branding = require('./branding.js');

/** Compact tables (class «fit»), the same on every page. A row is at most two lines: a name and one short fact; longer
 *  text is cut with «…» and TIP_JS shows it in full on hover. The table never scrolls sideways: columns marked «c3» leave
 *  first (width `mid`), and on a phone (`phone`) each row becomes a small card — the name (cell «nm»), then the rest on
 *  one line without the «c2» columns. «ph» = a word that only the card needs («Expires»), because it has no header. */
const fitCss = (sel: string, mid: number, phone: number) => { const tr = `${sel}>tbody>tr`, td = `${tr}>td`, col = (c: string) => `${sel}>*>tr>${c}`;      // «>»: a table inside a row keeps its own rules
  return `
${sel}{table-layout:fixed;overflow:visible}${sel} .ph{display:none}
${col('th')}{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${td}{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
${td}:not([colspan])>div,${td}:not([colspan]) .note,${td}:not([colspan]) .hint{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
${td}[colspan]{white-space:normal}${td}.ck{text-overflow:clip}
${td}.act{overflow:visible;text-align:right}${td}.act>*{vertical-align:middle}
@media (max-width:${mid}px){${sel}{display:table;overflow:visible}${sel}:has(>tbody>tr:only-child>td[colspan])>thead{display:none}${col('.c3')}{display:none}}
@media (max-width:${phone}px){${sel},${sel}>tbody{display:block}${sel}>thead,${col('.c2')},${td}:empty{display:none}${sel} .ph{display:inline}
${tr}:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;padding:10px 12px;border-bottom:1px solid var(--line)}
${tr}:last-child{border-bottom:0}${td}{border:0;padding:0;max-width:100%}
${td}.nm,${td}[colspan]{flex:1 1 100%;min-width:0}${td}.ck{flex:none}${td}.ck+td.nm{flex:1 1 calc(100% - 48px)}${td}.act{margin-left:auto}}
`; };
/** A cut text shows in full on hover (title), everywhere in a compact table; a «⋯» menu without room below opens upwards. */
const TIP_JS = `document.addEventListener('mouseover',function(e){var t=e.target&&e.target.closest?e.target:null;if(!t||!t.closest('table.fit'))return;
for(var i=0;t&&i<4&&t.tagName!=='TR';i++,t=t.parentElement){if(t.scrollWidth>t.clientWidth+1&&t.clientWidth&&!t.title&&!t.querySelector('[title],details')){t.title=t.textContent.trim();return}}});
document.addEventListener('toggle',function(e){var d=e.target;if(!d.matches||!d.matches('details.more'))return;d.classList.remove('up');
if(d.open){var m=d.querySelector('.menu').getBoundingClientRect();if(m.bottom>innerHeight&&d.getBoundingClientRect().top>m.height+8)d.classList.add('up')}},true);`;

const CSS = `
:root{--bg:#f5f6f9;--surface:#fff;--surface-2:#f0f2f7;--line:#e2e5ec;--text:#1b2030;--muted:#5c6579;
--brand:#344fa2;--brand-ink:#fff;--brand-soft:#e8ecf8;--ok:#18744c;--ok-soft:#e5f4ec;--warn:#925700;
--warn-soft:#fdf2df;--err:#c0392b;--err-soft:#fbe9e7;--radius:10px}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
--bg:#12151d;--surface:#1a1e29;--surface-2:#222737;--line:#2d3345;--text:#e6e8ef;--muted:#9aa3b5;
--brand:#7d95e6;--brand-ink:#0f1320;--brand-soft:#252d48;--ok:#4cc38a;--ok-soft:#173226;--warn:#e3a33a;
--warn-soft:#352914;--err:#ef6b5c;--err-soft:#3a1d1a}}
/* iOS Safari enlarges («inflates») text in wide blocks such as a sideways-scrolling table — the Connections
   «Details» column rendered at ~2× on iPhone (13.12.2026). Turn that off everywhere. */
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}*{box-sizing:border-box}html,body{margin:0}
body{background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:20px 24px 48px;max-width:1180px}
.toolbar{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:12px}.toolbar h1{font-size:18px;margin:0}
.sub,.note,.hint{color:var(--muted);font-size:13px}.hint{font-size:12px;margin-top:3px}
section{margin-top:22px}.sec-h{display:flex;align-items:center;gap:8px;margin-bottom:6px}.sec-h h2{font-size:15px;margin:0;display:flex;align-items:center;gap:8px}
.step{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--brand-soft);color:var(--brand);font-size:12px;font-weight:700}
.spacer{flex:1}
.warn{background:var(--err-soft);border:1px solid var(--err);color:var(--err);padding:9px 12px;border-radius:8px;margin-bottom:10px}
.warn.amber{background:var(--warn-soft);border-color:var(--warn);color:var(--warn)}
table{width:100%;border-collapse:separate;border-spacing:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
th{font-size:12px;color:var(--muted);font-weight:600;background:var(--surface-2)}td.act{white-space:nowrap;text-align:right}
code{font:12px ui-monospace,Consolas,monospace;background:var(--surface-2);padding:1px 5px;border-radius:4px}
a{color:var(--brand)}
button{font:inherit;height:32px;padding:0 12px;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;cursor:pointer;white-space:nowrap}
button:hover{border-color:var(--brand)}button.pri{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
button.del{color:var(--err)}button:disabled{opacity:.5;cursor:not-allowed}button.chip{height:auto;padding:4px 10px;margin:4px 4px 0 0}
.empty{padding:14px 4px;color:var(--muted);display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:170px 1fr;gap:10px 14px;align-items:start}.grid>label{padding-top:6px;font-weight:500}
input,select,textarea{font:inherit;color:var(--text);background:var(--surface);padding:6px 8px;border:1px solid var(--line);border-radius:6px;width:100%}
input[type=checkbox]{width:auto;margin-top:8px}textarea{font:12px ui-monospace,Consolas,monospace;min-height:90px}
.bad-in{border-color:var(--err)!important;box-shadow:0 0 0 2px var(--err-soft)}
.err{color:var(--err);font-size:12px;min-height:0}.err:empty{display:none}.req{color:var(--err)}
.row0{display:flex;gap:8px}.days label{margin-right:10px;white-space:nowrap;display:inline-flex;gap:4px;align-items:center}
.ok{color:var(--ok)}.bad{color:var(--err)}.pill{font-size:11px;padding:1px 8px;border-radius:99px;background:var(--brand-soft);color:var(--brand)}.off{opacity:.55}
pre{background:#0f172a;color:#e2e8f0;padding:10px;border-radius:6px;overflow:auto;max-height:280px;font-size:12px;margin:8px 0 0}
details.how{margin-top:6px}details.how summary{cursor:pointer;color:var(--brand);font-size:13px}
.tip{position:relative;cursor:help;color:var(--muted);font-size:13px}.tip-b{display:none;position:absolute;left:0;top:20px;z-index:5;width:340px;
  background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px;box-shadow:0 8px 24px rgba(16,24,40,.15);color:var(--text);font-weight:400}
.tip:hover .tip-b,.tip:focus .tip-b{display:block}
dialog{border:1px solid var(--line);border-radius:12px;padding:0;width:min(720px,94vw);background:var(--surface);color:var(--text);box-shadow:0 24px 60px rgba(16,24,40,.3)}
dialog::backdrop{background:rgba(15,23,42,.4)}
.dlg-h{padding:14px 20px;border-bottom:1px solid var(--line);font-weight:600;font-size:16px}
.dlg-b{padding:16px 20px;max-height:min(68vh,640px);overflow:auto}
.dlg-f{padding:12px 20px;border-top:1px solid var(--line);display:flex;gap:8px;align-items:center}.msg{font-size:13px}
#flash{position:fixed;top:12px;left:50%;transform:translate(-50%,-30px);opacity:0;transition:.2s;z-index:50;padding:8px 16px;border-radius:8px;
  background:var(--surface);border:1px solid var(--line);box-shadow:0 8px 24px rgba(16,24,40,.15);pointer-events:none;max-width:80vw}
#flash.on{opacity:1;transform:translate(-50%,0)}#flash.ok{border-color:var(--ok);color:var(--ok)}#flash.bad{border-color:var(--err);color:var(--err)}
.ic{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:7px;font-size:11px;font-weight:700;color:#fff;vertical-align:middle;margin-right:8px;flex:none}
.tname{display:flex;align-items:center}
@media (max-width:700px){body{padding:14px}.grid{grid-template-columns:1fr}.grid>label{padding-top:0}
  .sec-h{flex-wrap:wrap}.toolbar{gap:6px 10px}}
/* Wide tables (Share links 8 columns, Telegram 7) scroll sideways inside themselves instead of widening
   the page — up to tablet width (Share links still overflowed at 768px with a 700px breakpoint). */
@media (max-width:900px){table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}th,td{white-space:nowrap}
  td .note,td .hint{white-space:normal;min-width:140px}}
@media (pointer:coarse){button,.more>summary{min-height:38px}button.chip{min-height:32px}}
/* Safari on a phone zooms in on a field with smaller letters (see cockpit.css). */
@media (pointer:coarse) and (max-width:760px){input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px!important}}
/* «⋯» menu of a row: one main button at most stays in the row, the other actions live here. */
.more{position:relative;display:inline-block}.more>summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  height:32px;min-width:34px;border:1px solid var(--line);border-radius:8px;background:var(--surface);vertical-align:middle}.more>summary::-webkit-details-marker{display:none}
.more>summary:hover{border-color:var(--brand)}
.more .menu{position:absolute;right:0;top:36px;z-index:5;background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.14);
  padding:4px;min-width:200px;display:flex;flex-direction:column}
.more.up .menu{top:auto;bottom:36px}
.more .menu button{border:0;background:none;text-align:left;justify-content:flex-start;height:34px;width:100%}.more .menu button:hover{background:var(--surface-2)}
/* A name or a count that opens something, without looking like a button. */
button.lk{border:0;background:none;padding:2px 0;height:auto;min-height:24px;font:inherit;color:inherit;text-align:left;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
button.lk:hover{text-decoration:underline}
` + fitCss('table.fit', 900, 600);

export = { CSS: () => CSS + branding.frameCss(), fitCss, TIP_JS };
