/* viz/png.ts — a chart as a PNG image: the drawing of viz.js with its title, a line below the title and its legend.
 *
 * Always on white, with the light colours, whatever the theme of the page: the image goes into slides and documents.
 * SVG charts are drawn by the browser from their own markup; tables and big numbers are painted cell by cell from where the page
 * shows them. Nothing leaves the browser. Texts are taken from the page, so the image is in the language of the page.
 *
 * Browser: window.DixiPng.save(el, { title, sub: [text], legend: element, below: the legend goes under the chart }) → Promise. Node: require('./viz/png.js') for fileName and wrap. */
import V = require('./viz.js');
/** A chart as the browser drew it, and a box of the page with its place. */
interface Picture { img: any; w: number; h: number }
interface Box { n: any; x: number; y: number; w: number; h: number }

var INK = '#16123F', MUTED = '#6b748a', LINE = '#e3e6ef', PAD = 20, MAXW = 6000, MAXH = 12000, MAXA = 32000000;

function fileName(title: any) { return (String(title || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chart') + '.png'; }
/** Lines of at most w wide; measure = width of a text. A word wider than a line stays whole. */
function wrap(text: any, w: number, measure: (t: string) => number) {
  var out = [], line = '';
  String(text || '').split(/\s+/).filter(Boolean).forEach(function (x) { var t = line ? line + ' ' + x : x; if (line && measure(t) > w) { out.push(line); line = x; } else line = t; });
  if (line) out.push(line);
  return out;
}
function picture(svg: any, font: string) {
  var c = svg.cloneNode(true), w = +svg.getAttribute('width'), h = +svg.getAttribute('height'), st = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  st.textContent = V.CSS; c.insertBefore(st, c.firstChild); c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('style', 'font-family:' + font.replace(/"/g, "'"));
  return new Promise<Picture>(function (ok, no) {
    var i = new Image(); i.onload = function () { ok({ img: i, w: w, h: h }); }; i.onerror = function () { no(new Error('The image could not be created.')); };
    i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
  });
}
/** Tables, big numbers and notes: each box where the page shows it, relative to the chart. Under larger text (a theme) the page shows them
 *  larger than they are drawn: z takes that back. */
function boxes(el: any, sel: string) {
  var b = el.getBoundingClientRect(), z = Math.round(b.width / (el.offsetWidth || b.width || 1) * 20) / 20 || 1;
  return Array.prototype.map.call(el.querySelectorAll(sel), function (n: any): Box { var r = n.getBoundingClientRect(); return { n: n, x: (r.left - b.left) / z + el.scrollLeft, y: (r.top - b.top) / z + el.scrollTop, w: r.width / z, h: r.height / z }; }).filter(function (x: any) { return x.w > 0 && x.h > 0; }) as Box[];
}

/** Texts that are not on the page go through it for a moment: the language layer of Dixi translates what it finds there. */
function spoken(texts: string[]) {
  var d = document.createElement('div'); d.setAttribute('aria-hidden', 'true'); d.style.cssText = 'position:fixed;left:-9999px;top:0;white-space:nowrap';
  texts.forEach(function (t) { var s = document.createElement('div'); s.textContent = t; d.appendChild(s); }); document.body.appendChild(d);
  return new Promise<string[]>(function (ok) { setTimeout(function () { var r = Array.prototype.map.call(d.children, function (s: any) { return s.textContent; }) as string[]; d.remove(); ok(r); }, 60); });
}
function draw(el: any, o: any) { return spoken(o.sub || []).then(function (sub) { return paint(el, Object.assign({}, o, { sub: sub.join(' · ') })); }); }
function paint(el: any, o: any) {
  var svgs = Array.prototype.slice.call(el.querySelectorAll('svg.vz')), cells = boxes(el, '.vz-xt th, .vz-xt td'), kpis = boxes(el, '.vz-kpi'), notes = Array.prototype.map.call(el.querySelectorAll('.vz-note'), function (n: any) { return n.innerText; }) as string[];
  if (!svgs.length && !cells.length && !kpis.length) return Promise.reject(new Error('No view to download.'));
  var font = getComputedStyle(el).fontFamily || 'sans-serif', all = cells.concat(kpis);
  return Promise.all(svgs.map(function (s) { return picture(s, font); })).then(function (pics) {
    // Painted boxes keep their places, moved so that the first one starts at the top left.
    var x0 = Math.min.apply(null, all.map(function (b) { return b.x; })), y0 = Math.min.apply(null, all.map(function (b) { return b.y; }));
    var bw = all.length ? Math.max.apply(null, all.map(function (b) { return b.x + b.w; })) - x0 : 0, bh = all.length ? Math.max.apply(null, all.map(function (b) { return b.y + b.h; })) - y0 : 0;
    var w = Math.max.apply(null, [320, bw].concat(pics.map(function (p) { return p.w; })));
    var cv = document.createElement('canvas'), x = cv.getContext('2d')!, F = function (size: any, weight?: number) { x.font = (weight || 400) + ' ' + size + 'px ' + font; }, mt = function (t: any) { return x.measureText(t).width; };
    F(16, 700); var title = wrap(o.title, w, mt); F(12); var sub = wrap(o.sub, w, mt), foot = notes.reduce(function (a, n) { return n.split('\n').reduce(function (b, line) { return b.concat(wrap(line, w, mt)); }, a); }, [] as string[]);
    var leg = legend(o.legend, w, mt), top = PAD + title.length * 21 + sub.length * 17 + (leg.h && !o.below ? leg.h + 6 : 0) + 8;
    var body = pics.reduce(function (s, p) { return s + p.h; }, 0) + bh, W = Math.ceil(w + 2 * PAD), H = Math.ceil(top + body + (leg.h && o.below ? leg.h + 6 : 0) + (foot.length ? 8 + foot.length * 17 : 0) + PAD);
    if (W > MAXW || H > MAXH) throw new Error('This view is too large for an image. Apply a filter, or download the CSV file.');
    var k = Math.min(2, Math.sqrt(MAXA / (W * H)));                 // sharp on slides; smaller when the view is very large
    cv.width = Math.round(W * k); cv.height = Math.round(H * k); x.scale(k, k);
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic';
    var y = PAD + 15; x.fillStyle = INK; F(16, 700); title.forEach(function (t) { x.fillText(t, PAD, y); y += 21; });
    x.fillStyle = MUTED; F(12); sub.forEach(function (t) { x.fillText(t, PAD, y - 3); y += 17; });
    var key = function (y0: number) { leg.items.forEach(function (i) { var lx = PAD + i.x, ly = y0 - 8 + i.y; if (i.grad) { var g = x.createLinearGradient(lx, 0, lx + 90, 0); i.stops.forEach(function (c: any, n: any) { g.addColorStop(n / (i.stops.length - 1), c); }); x.fillStyle = g; x.fillRect(lx, ly, 90, 10); return; } if (i.color) { x.fillStyle = i.color; x.fillRect(lx, ly, 10, 10); lx += 14; } x.fillStyle = MUTED; x.fillText(i.text, lx, ly + 9); }); };
    if (!o.below) key(y);
    y = top; pics.forEach(function (p) { x.drawImage(p.img, PAD, y, p.w, p.h); y += p.h; });
    cells.forEach(function (b) { cell(x, b, PAD + b.x - x0, y + b.y - y0, F, mt); });
    kpis.forEach(function (b) { kpi(x, b, PAD + b.x - x0, y + b.y - y0, F); });
    y += bh; x.textAlign = 'left'; if (o.below && leg.h) { F(12); key(y + 16); y += leg.h + 6; }
    y += 18; x.fillStyle = MUTED; F(12); foot.forEach(function (t: any) { x.fillText(t, PAD, y); y += 17; });
    return cv;
  });
}
function legend(el: any, w: number, mt: (t: string) => number) {
  var items: any[] = [], x = 0, y = 0;
  if (el) Array.prototype.forEach.call(el.children, function (s: any) {
    var i = s.querySelector('i'), t = s.textContent.trim(), grad = s.classList.contains('vz-grad'), stops = s.getAttribute('data-g'), n = grad ? 90 : mt(t) + (i ? 14 : 0);
    if (!grad && !t) return;
    if (x && x + n > w) { x = 0; y += 18; }
    items.push({ x: x, y: y, text: t, grad: grad, stops: stops ? stops.split('|') : ['rgb(228,225,252)', 'rgb(76,63,224)'], color: i ? i.style.backgroundColor : '' }); x += n + 14;
  });
  return { items: items, h: items.length ? y + 18 : 0 };
}
function cell(x: any, b: any, l: any, t: any, F: any, mt: (t: string) => number) {
  var n = b.n, head = n.tagName === 'TH' || n.classList.contains('rh'), s = n.style, right = n.tagName === 'TD' && !n.classList.contains('rh'), strong = head || (n.parentNode && n.parentNode.classList.contains('tot'));
  x.fillStyle = s.backgroundColor || (head ? '#f8f9fc' : '#fff'); x.fillRect(l, t, b.w, b.h); x.strokeStyle = LINE; x.lineWidth = 1; x.strokeRect(l + 0.5, t + 0.5, b.w - 1, b.h - 1);
  x.fillStyle = s.color || INK; F(12.5, strong ? 600 : 400); var lines = n.innerText.split('\n'), y = t + b.h / 2 - (lines.length - 1) * 9 + 4.5;
  lines.forEach(function (v: any) { var tw = mt(v); x.fillText(v, right ? l + b.w - 9 - tw : n.classList.contains('rh') ? l + 9 : l + (b.w - tw) / 2, y); y += 18; });
}
function kpi(x: any, b: any, l: any, t: any, F: any) {
  x.strokeStyle = LINE; x.lineWidth = 1; x.strokeRect(l + 0.5, t + 0.5, b.w - 1, b.h - 1);
  x.fillStyle = MUTED; F(12); x.fillText(b.n.querySelector('.l').innerText, l + 20, t + 30); x.fillStyle = INK; var v = b.n.querySelector('.v'); F(parseFloat(v.style.fontSize) || 30, 800); x.fillText(v.innerText, l + 20, t + 66);
}

function save(el: any, o: any) {
  o = o || {};
  return draw(el, o).then(function (cv) { return new Promise<Blob>(function (ok, no) { cv.toBlob(function (b: any) { if (b) ok(b); else no(new Error('The image could not be created.')); }, 'image/png'); }); }).then(function (b) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fileName(o.title); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    return { name: a.download, bytes: b.size };
  });
}
export = { save, draw, fileName, wrap };
