# -*- coding: utf-8 -*-
"""Three sample reports for Dixi demos — FAKE NUMBERS for a fictional company («Harbor Lane Market»).

    python samples/build_samples.py            → samples/dist/{sales-weekly,store-scorecard,inventory-health}.html

Each file is self-contained (no external links), light/dark following the OS, with hover tooltips and a
«Table» button next to every chart. Numbers come from a fixed seed, so a rebuild is identical. Palette: the
reference set of the dataviz skill (validate_palette.js run: the first 3 slots PASS in light and dark; orange/teal
are under 3:1 on a light background → always direct labels + a table).
"""
import json
import math
import os
import random

RA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dist')
CONG_TY = 'Harbor Lane Market'
KY = '2026-12-11'

R = random.Random(20261212)

REGIONS = ['North', 'Coast', 'Central', 'Highlands', 'South']
CATS = ['Fresh produce', 'Dairy & eggs', 'Bakery', 'Meat & seafood', 'Beverages', 'Snacks',
        'Frozen', 'Household', 'Personal care', 'Pantry staples']

# ── CSS + JS dùng chung ──────────────────────────────────────────────────────
CSS = r"""
.viz-root{color-scheme:light;--bg:#F7F7FB;--surface-1:#ffffff;--surface-2:#f2f2f7;--line:#e6e6ee;
--text-primary:#191919;--text-secondary:#666666;--brand:#4C3FE0;--ink:#16123F;
--series-1:#257de0;--series-2:#f47230;--series-3:#00b894;--good:#0aac23;--warning:#fbb315;--critical:#dc3c3d;
--good-text:#006c10;--warn-text:#8a5a00;--crit-text:#b3261e;--gray-mid:#efefef;
--seq-1:#cce3fd;--seq-2:#9dc8f7;--seq-3:#6aabf1;--seq-4:#338ced;--seq-5:#2370cd;--seq-6:#1757ac;--seq-7:#0e3d7e}
@media (prefers-color-scheme:dark){:root:where(:not([data-theme="light"])) .viz-root{color-scheme:dark;
--bg:#111018;--surface-1:#191919;--surface-2:#222228;--line:#33333b;--text-primary:#efefef;--text-secondary:#9c9c9c;
--series-1:#338ced;--series-2:#e76624;--series-3:#00a888;--good-text:#4fd06a;--warn-text:#fbb315;--crit-text:#ff8a80;--gray-mid:#383838;
--seq-1:#0f3a70;--seq-2:#1757ac;--seq-3:#2370cd;--seq-4:#338ced;--seq-5:#6aabf1;--seq-6:#9dc8f7;--seq-7:#cce3fd}}
/* Dark: sequential scale reversed — close to the background = less, brighter = more; the lightest step of the ordinal scale stays ≥ step 600. */
*{box-sizing:border-box}html,body{margin:0}
body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.viz-root{background:var(--bg);color:var(--text-primary);min-height:100vh;padding:0 0 40px}
.top{background:var(--ink);color:#fff;padding:18px 28px}
.top h1{margin:0;font-size:20px;font-weight:650;letter-spacing:-.01em}
.top .sub{opacity:.75;font-size:13px;margin-top:2px}
.demo{display:inline-block;margin-left:10px;background:#FF6A3D;color:#16123F;font-size:11px;font-weight:700;
padding:2px 8px;border-radius:99px;vertical-align:middle;letter-spacing:.02em}
.wrap{max-width:1180px;margin:0 auto;padding:20px 24px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:16px}
.tile{background:var(--surface-1);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.tile .k{color:var(--text-secondary);font-size:12.5px}
.tile .v{font-size:26px;font-weight:650;margin-top:2px;font-variant-numeric:tabular-nums}
.tile .d{font-size:12.5px;margin-top:2px;color:var(--text-secondary)}
.up{color:var(--good-text)}.down{color:var(--crit-text)}
.grid2{display:grid;grid-template-columns:1.6fr 1fr;gap:16px}
@media (max-width:860px){.grid2{grid-template-columns:1fr}}
.card{background:var(--surface-1);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:16px;min-width:0}
.card h2{font-size:15px;margin:0;font-weight:650}
.card .cap{color:var(--text-secondary);font-size:12.5px;margin:2px 0 10px}
.card .hd{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.btn{font:inherit;font-size:12px;border:1px solid var(--line);background:var(--surface-2);color:var(--text-primary);
border-radius:8px;padding:4px 10px;cursor:pointer}
.btn:hover{border-color:var(--text-secondary)}
.legend{display:flex;gap:16px;font-size:12.5px;color:var(--text-secondary);margin:0 0 6px}
.legend i{display:inline-block;width:12px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
.legend i.sq{height:10px;width:10px;border-radius:2px}
svg text{fill:var(--text-secondary);font-size:11.5px;font-variant-numeric:tabular-nums}
svg text.lbl{fill:var(--text-primary);font-weight:600}
.gridl{stroke:var(--line);stroke-width:1}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th{font-size:12px;color:var(--text-secondary);font-weight:600;position:sticky;top:0;background:var(--surface-1)}
th:first-child,td:first-child,th.l,td.l{text-align:left}
th.sort{cursor:pointer}th.sort:hover{color:var(--text-primary)}
.tbl{max-height:none;overflow:auto}
/* Phones: a 5–10 column table scrolls sideways inside its card instead of widening the page (it pushed the
   page to ~440px on a 375px phone and the browser zoomed everything out). */
@media (max-width:640px){table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}}
.hidden{display:none}
.tip{position:fixed;pointer-events:none;background:var(--surface-1);color:var(--text-primary);border:1px solid var(--line);
box-shadow:0 6px 24px rgba(0,0,0,.14);border-radius:8px;padding:8px 10px;font-size:12.5px;z-index:9;display:none;min-width:140px}
.tip b{display:block;margin-bottom:2px}
.tip .row{display:flex;justify-content:space-between;gap:14px}
.tip .sw{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px}
.status{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:12.5px}
.status .dot{width:9px;height:9px;border-radius:50%}
.filters{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0 0 14px}
.filters select,.filters input{font:inherit;font-size:13px;padding:6px 10px;border-radius:8px;border:1px solid var(--line);
background:var(--surface-1);color:var(--text-primary)}
.foot{color:var(--text-secondary);font-size:12px;margin-top:6px}
"""

JS = r"""
const $=s=>document.querySelector(s);
const NS='http://www.w3.org/2000/svg';
const el=(t,a,p)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e;};
const css=v=>getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(v).trim();
const fmt=(n,d=0)=>n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const money=n=>Math.abs(n)>=1e6?'$'+fmt(n/1e6,2)+'M':Math.abs(n)>=1e3?'$'+fmt(n/1e3,1)+'K':'$'+fmt(n);
const pct=(n,d=1)=>(n>0?'+':'')+fmt(n*100,d)+'%';
const tip=document.createElement('div');tip.className='tip';document.querySelector('.viz-root').appendChild(tip);
function showTip(html,ev){tip.innerHTML=html;tip.style.display='block';
  const w=tip.offsetWidth,h=tip.offsetHeight;let x=ev.clientX+14,y=ev.clientY+14;
  if(x+w>innerWidth-8)x=ev.clientX-w-14;if(y+h>innerHeight-8)y=ev.clientY-h-14;tip.style.left=x+'px';tip.style.top=y+'px';}
function hideTip(){tip.style.display='none';}
function niceMax(v){const p=Math.pow(10,Math.floor(Math.log10(v)));const m=v/p;return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p;}
function tableToggle(btn,chart,table){btn.addEventListener('click',()=>{const t=table.classList.toggle('hidden');
  chart.classList.toggle('hidden',!t);btn.textContent=t?'Table':'Chart';});}
/* Lines: several series, one axis, crosshair + tooltip, end-of-line labels. */
function lineChart(host,o){
  const W=host.clientWidth||700,H=o.h||260,m={l:52,r:78,t:12,b:28};
  const svg=el('svg',{viewBox:`0 0 ${W} ${H}`,width:'100%',height:H,role:'img','aria-label':o.label},host);
  const n=o.x.length,iw=W-m.l-m.r,ih=H-m.t-m.b;
  const st=niceMax(Math.max(...o.series.flatMap(s=>s.v))/4),mx=st*Math.ceil(Math.max(...o.series.flatMap(s=>s.v))/st);
  const X=i=>m.l+iw*i/(n-1),Y=v=>m.t+ih*(1-v/mx);
  for(let v=0;v<=mx+1e-9;v+=st){const y=Y(v);el('line',{x1:m.l,x2:W-m.r,y1:y,y2:y,class:'gridl'},svg);
    el('text',{x:m.l-8,y:y+4,'text-anchor':'end'},svg).textContent=o.fy(v);}
  o.x.forEach((t,i)=>{if(i%o.every===0||i===n-1)el('text',{x:X(i),y:H-8,'text-anchor':'middle'},svg).textContent=t;});
  o.series.forEach(s=>{const d=s.v.map((v,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1)).join(' ');
    if(s.area)el('path',{d:d+` L${X(n-1)} ${Y(0)} L${X(0)} ${Y(0)} Z`,fill:css(s.color),opacity:.1},svg);
    el('path',{d,fill:'none',stroke:css(s.color),'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round'},svg);
    const lv=s.v[n-1];el('circle',{cx:X(n-1),cy:Y(lv),r:4.5,fill:css(s.color),stroke:css('--surface-1'),'stroke-width':2},svg);
    const t=el('text',{x:X(n-1)+9,y:Y(lv)+(s.dy||0)+4,class:'lbl'},svg);t.textContent=s.name+' '+o.fy(lv);});
  const cross=el('line',{y1:m.t,y2:H-m.b,stroke:css('--text-secondary'),'stroke-width':1,opacity:0},svg);
  const dots=o.series.map(s=>el('circle',{r:4.5,fill:css(s.color),stroke:css('--surface-1'),'stroke-width':2,opacity:0},svg));
  const hit=el('rect',{x:m.l,y:m.t,width:iw,height:ih,fill:'transparent'},svg);
  hit.addEventListener('mousemove',ev=>{const r=svg.getBoundingClientRect(),sx=(ev.clientX-r.left)*W/r.width;
    const i=Math.max(0,Math.min(n-1,Math.round((sx-m.l)/iw*(n-1))));cross.setAttribute('x1',X(i));cross.setAttribute('x2',X(i));cross.setAttribute('opacity',.5);
    dots.forEach((d,k)=>{d.setAttribute('cx',X(i));d.setAttribute('cy',Y(o.series[k].v[i]));d.setAttribute('opacity',1);});
    showTip('<b>'+o.xFull[i]+'</b>'+o.series.map(s=>`<div class="row"><span><span class="sw" style="background:${css(s.color)}"></span>${s.name}</span><span>${o.fy(s.v[i])}</span></div>`).join('')+(o.extra?o.extra(i):''),ev);});
  hit.addEventListener('mouseleave',()=>{cross.setAttribute('opacity',0);dots.forEach(d=>d.setAttribute('opacity',0));hideTip();});
}
/* Horizontal bars, one series, sorted descending, value at the end of each bar. */
function barH(host,o){
  const W=host.clientWidth||420,row=34,m={l:o.ml||108,r:64,t:4,b:6},H=m.t+m.b+row*o.items.length;
  const svg=el('svg',{viewBox:`0 0 ${W} ${H}`,width:'100%',height:H,role:'img','aria-label':o.label},host);
  const mx=Math.max(...o.items.map(d=>d.v)),iw=W-m.l-m.r;
  o.items.forEach((d,i)=>{const y=m.t+i*row,bh=Math.min(20,row-10),w=Math.max(2,iw*d.v/mx),yy=y+(row-bh)/2;
    el('text',{x:m.l-10,y:y+row/2+4,'text-anchor':'end'},svg).textContent=d.k;
    const r=4,x0=m.l,p=`M${x0} ${yy} H${x0+w-r} Q${x0+w} ${yy} ${x0+w} ${yy+r} V${yy+bh-r} Q${x0+w} ${yy+bh} ${x0+w-r} ${yy+bh} H${x0} Z`;
    const b=el('path',{d:p,fill:css(d.color||o.color)},svg);
    el('text',{x:x0+w+8,y:y+row/2+4,class:'lbl'},svg).textContent=o.fv(d.v);
    const hit=el('rect',{x:0,y,width:W,height:row,fill:'transparent'},svg);
    hit.addEventListener('mousemove',ev=>{b.setAttribute('opacity',.85);showTip('<b>'+d.k+'</b>'+o.tip(d),ev);});
    hit.addEventListener('mouseleave',()=>{b.setAttribute('opacity',1);hideTip();});});
}
/* Sparklines in the table. */
function spark(v,color){const W=96,H=24,mn=Math.min(...v),mx=Math.max(...v),X=i=>2+(W-4)*i/(v.length-1),Y=x=>H-3-(H-6)*(x-mn)/((mx-mn)||1);
  const d=v.map((x,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(x).toFixed(1)).join(' ');
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(v.length-1)}" cy="${Y(v[v.length-1])}" r="2.6" fill="${color}"/></svg>`;}
function sortable(tbl){tbl.querySelectorAll('th.sort').forEach((th,ci)=>{th.addEventListener('click',()=>{
  const idx=[...th.parentNode.children].indexOf(th),tb=tbl.tBodies[0],rows=[...tb.rows],dir=th.dataset.dir==='a'?'d':'a';th.dataset.dir=dir;
  rows.sort((a,b)=>{const x=a.cells[idx].dataset.v??a.cells[idx].textContent,y=b.cells[idx].dataset.v??b.cells[idx].textContent;
    const nx=parseFloat(x),ny=parseFloat(y);const c=isNaN(nx)||isNaN(ny)?String(x).localeCompare(String(y)):nx-ny;return dir==='a'?c:-c;});
  rows.forEach(r=>tb.appendChild(r));});});}
"""


def trang(ma, tieu_de, phu_de, than, js):
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{tieu_de} — {CONG_TY}</title><style>html{{-webkit-text-size-adjust:100%;text-size-adjust:100%}}{CSS}</style></head>
<body><div class="viz-root">
<div class="top"><h1>{tieu_de}<span class="demo">DEMO · FICTIONAL DATA</span></h1><div class="sub">{CONG_TY} · {phu_de}</div></div>
<div class="wrap">{than}
<div class="foot">All figures are generated sample data for a fictional retailer, for demonstration only. Built with Dixi.</div>
</div></div>
<script>{JS}
{js}</script></body></html>"""


# ── 1. Weekly Sales Review ───────────────────────────────────────────────────
def sales_weekly():
    tuan = []
    import datetime as dt
    cuoi = dt.date(2026, 12, 6)
    for i in range(13):
        d = cuoi - dt.timedelta(weeks=12 - i)
        tuan.append(d)
    ly = []
    ty = []
    base = 1_820_000
    for i in range(13):
        mua = 1 + 0.10 * math.sin(i / 2.2) + (0.09 if i >= 10 else 0)
        l = base * mua * (1 + R.uniform(-0.03, 0.03))
        t = l * (1.055 + R.uniform(-0.035, 0.045))
        ly.append(round(l))
        ty.append(round(t))
    vung = []
    for k, w in zip(REGIONS, [0.27, 0.24, 0.21, 0.15, 0.13]):
        s = ty[-1] * w
        vung.append({'k': k, 'v': round(s), 'ly': round(s / (1 + R.uniform(-0.02, 0.12))), 'stores': R.randint(4, 7)})
    vung.sort(key=lambda d: -d['v'])
    nhom = []
    tong = ty[-1]
    trong = [0.17, 0.11, 0.06, 0.14, 0.12, 0.09, 0.08, 0.08, 0.07, 0.08]
    for k, w in zip(CATS, trong):
        s = tong * w
        nhom.append({'k': k, 'v': round(s), 'yoy': round(R.uniform(-0.06, 0.16), 4),
                     'gm': round(R.uniform(0.18, 0.41), 4), 'share': w})
    nhom.sort(key=lambda d: -d['v'])
    tx = round(ty[-1] / 23.6)
    tx_lw = round(ty[-2] / 23.1)
    data = {
        'x': [f"W{d.isocalendar()[1]}" for d in tuan],
        'xFull': [f"Week {d.isocalendar()[1]} · ending {d.strftime('%b %d, %Y')}" for d in tuan],
        'ty': ty, 'ly': ly, 'regions': vung, 'cats': nhom,
        'kpi': {'sales': ty[-1], 'salesLw': ty[-2], 'salesLy': ly[-1], 'tx': tx, 'txLw': tx_lw,
                'gm': 0.297, 'gmLw': 0.291},
    }
    than = """
<div class="tiles" id="tiles"></div>
<div class="grid2">
 <div class="card"><div class="hd"><div><h2>Net sales by week</h2><div class="cap">Last 13 weeks, this year vs last year</div></div><button class="btn" id="b1">Table</button></div>
  <div class="legend"><span><i style="background:var(--series-1)"></i>This year</span><span><i style="background:var(--series-2)"></i>Last year</span></div>
  <div id="c1"></div><div id="t1" class="tbl hidden"></div></div>
 <div class="card"><div class="hd"><div><h2>Net sales by region</h2><div class="cap">Week 49 · sorted by sales</div></div><button class="btn" id="b2">Table</button></div>
  <div id="c2"></div><div id="t2" class="tbl hidden"></div></div>
</div>
<div class="card"><h2>Category performance</h2><div class="cap">Week 49 · click a column to sort</div>
 <table id="t3"><thead><tr><th class="sort l">Category</th><th class="sort">Net sales</th><th class="sort">Share</th><th class="sort">vs last year</th><th class="sort">Gross margin</th></tr></thead><tbody></tbody></table></div>
"""
    js = "const D=" + json.dumps(data) + r""";
const k=D.kpi,d=(a,b)=>a/b-1;
const tiles=[['Net sales (week)',money(k.sales),d(k.sales,k.salesLw),'vs last week',d(k.sales,k.salesLy),'vs last year'],
 ['Transactions',fmt(k.tx),d(k.tx,k.txLw),'vs last week'],
 ['Average basket','$'+fmt(k.sales/k.tx,2),d(k.sales/k.tx,k.salesLw/k.txLw),'vs last week'],
 ['Gross margin',fmt(k.gm*100,1)+'%',k.gm-k.gmLw,'pts vs last week',null,null,true]];
$('#tiles').innerHTML=tiles.map(t=>{const f=(v,l)=>v==null?'':`<span class="${v>=0?'up':'down'}">${v>=0?'▲':'▼'} ${t[6]?fmt(Math.abs(v)*100,1):pct(v).replace(/^[+-]/,'')}</span> ${l}`;
 return `<div class="tile"><div class="k">${t[0]}</div><div class="v">${t[1]}</div><div class="d">${f(t[2],t[3])}${t[4]!=null?' · '+f(t[4],t[5]):''}</div></div>`;}).join('');
lineChart($('#c1'),{label:'Net sales by week, this year vs last year',x:D.x,xFull:D.xFull,every:2,fy:money,
 series:[{name:'TY',v:D.ty,color:'--series-1',area:true,dy:-6},{name:'LY',v:D.ly,color:'--series-2',dy:10}],
 extra:i=>`<div class="row"><span>vs last year</span><span>${pct(D.ty[i]/D.ly[i]-1)}</span></div>`});
$('#t1').innerHTML='<table><thead><tr><th>Week</th><th>This year</th><th>Last year</th><th>Change</th></tr></thead><tbody>'+
 D.x.map((w,i)=>`<tr><td>${D.xFull[i]}</td><td>${money(D.ty[i])}</td><td>${money(D.ly[i])}</td><td>${pct(D.ty[i]/D.ly[i]-1)}</td></tr>`).join('')+'</tbody></table>';
tableToggle($('#b1'),$('#c1'),$('#t1'));
barH($('#c2'),{label:'Net sales by region',items:D.regions,color:'--series-1',fv:money,ml:84,
 tip:r=>`<div class="row"><span>Net sales</span><span>${money(r.v)}</span></div><div class="row"><span>vs last year</span><span>${pct(r.v/r.ly-1)}</span></div><div class="row"><span>Stores</span><span>${r.stores}</span></div>`});
$('#t2').innerHTML='<table><thead><tr><th>Region</th><th>Net sales</th><th>vs LY</th><th>Stores</th></tr></thead><tbody>'+
 D.regions.map(r=>`<tr><td>${r.k}</td><td>${money(r.v)}</td><td>${pct(r.v/r.ly-1)}</td><td>${r.stores}</td></tr>`).join('')+'</tbody></table>';
tableToggle($('#b2'),$('#c2'),$('#t2'));
$('#t3 tbody').innerHTML=D.cats.map(c=>`<tr><td>${c.k}</td><td data-v="${c.v}">${money(c.v)}</td><td data-v="${c.share}">${fmt(c.share*100,1)}%</td><td data-v="${c.yoy}" class="${c.yoy>=0?'up':'down'}">${c.yoy>=0?'▲':'▼'} ${pct(c.yoy).replace(/^[+-]/,'')}</td><td data-v="${c.gm}">${fmt(c.gm*100,1)}%</td></tr>`).join('');
sortable($('#t3'));
"""
    return trang('sales-weekly', 'Weekly Sales Review', 'Week 49 · ending Dec 6, 2026', than, js)


# ── 2. Store Scorecard ───────────────────────────────────────────────────────
def store_scorecard():
    ten = ['Harbor Point', 'Riverside', 'Old Town', 'Maple Square', 'Bayview', 'Summit', 'Greenway', 'Lakeside',
           'Market Street', 'Pine Hill', 'Westgate', 'Eastfield', 'Sunset Blvd', 'Cedar Park', 'Northbridge',
           'Seaside', 'Hillcrest', 'Willow Creek', 'Stonebridge', 'Airport Plaza', 'University', 'Canal Walk',
           'Orchard', 'Valley Mall']
    stores = []
    for i, t in enumerate(ten):
        reg = REGIONS[i % 5]
        target = R.choice([380, 420, 460, 510, 560, 620]) * 1000
        att = R.gauss(0.99, 0.06)
        sales = round(target * att * (11 / 31))      # MTD up to day 11
        tgt_mtd = round(target * 11 / 31)
        tuan = []
        v = target / 4.4 * R.uniform(0.9, 1.05)
        for _ in range(8):
            v *= 1 + R.uniform(-0.06, 0.07)
            tuan.append(round(v))
        stores.append({'id': f"S{101 + i}", 'name': t, 'region': reg, 'sales': sales, 'target': tgt_mtd,
                       'att': round(sales / tgt_mtd, 4), 'gm': round(R.uniform(0.255, 0.335), 4),
                       'shrink': round(max(0.004, R.gauss(0.013, 0.004)), 4), 'nps': R.randint(28, 71), 'weeks': tuan})
    data = {'stores': stores, 'regions': REGIONS}
    than = """
<div class="tiles" id="tiles"></div>
<div class="filters"><label>Region <select id="fReg"><option value="">All regions</option></select></label>
<input id="fQ" type="search" placeholder="Search store…"><span class="foot" id="fN"></span></div>
<div class="card"><h2>Stores — month to date</h2><div class="cap">Dec 1–11, 2026 · status from sales vs target: On track ≥ 100%, Watch 95–100%, Behind &lt; 95% · click a column to sort</div>
<div class="tbl"><table id="t"><thead><tr><th class="sort l">Store</th><th class="sort l">Region</th><th class="sort">Sales MTD</th><th class="sort">Target MTD</th><th class="sort">vs target</th><th class="sort l">Status</th><th class="sort">Gross margin</th><th class="sort">Shrink</th><th class="sort">NPS</th><th class="l">Weekly sales, 8 wks</th></tr></thead><tbody></tbody></table></div></div>
"""
    js = "const D=" + json.dumps(data) + r""";
const st=a=>a>=1?['On track','--good','good']:a>=.95?['Watch','--warning','warn']:['Behind','--critical','crit'];
D.regions.forEach(r=>{const o=document.createElement('option');o.value=r;o.textContent=r;$('#fReg').appendChild(o);});
function draw(){const rg=$('#fReg').value,q=$('#fQ').value.trim().toLowerCase();
 const ds=D.stores.filter(s=>(!rg||s.region===rg)&&(!q||s.name.toLowerCase().includes(q)||s.id.toLowerCase().includes(q)));
 const n=k=>ds.filter(s=>st(s.att)[0]===k).length,sum=ds.reduce((a,s)=>a+s.sales,0),tg=ds.reduce((a,s)=>a+s.target,0);
 $('#tiles').innerHTML=[['Sales MTD',money(sum),`${pct(sum/tg-1)} vs target`],['On track',n('On track'),'stores at or above target'],
  ['Watch',n('Watch'),'stores within 5% of target'],['Behind',n('Behind'),'stores more than 5% below target']]
  .map((t,i)=>`<div class="tile"><div class="k">${i?`<span class="status"><span class="dot" style="background:var(${['','--good','--warning','--critical'][i]})"></span>${t[0]}</span>`:t[0]}</div><div class="v">${t[1]}</div><div class="d">${t[2]}</div></div>`).join('');
 $('#fN').textContent=ds.length+' of '+D.stores.length+' stores';
 const c=css('--series-1');
 $('#t tbody').innerHTML=ds.map(s=>{const x=st(s.att);return `<tr><td><b>${s.name}</b> <span class="foot">${s.id}</span></td><td>${s.region}</td>
 <td data-v="${s.sales}">${money(s.sales)}</td><td data-v="${s.target}">${money(s.target)}</td><td data-v="${s.att}">${fmt(s.att*100,1)}%</td>
 <td data-v="${s.att}"><span class="status"><span class="dot" style="background:var(${x[1]})"></span><span class="${x[2]==='good'?'up':x[2]==='crit'?'down':''}">${x[0]}</span></span></td>
 <td data-v="${s.gm}">${fmt(s.gm*100,1)}%</td><td data-v="${s.shrink}">${fmt(s.shrink*100,2)}%</td><td data-v="${s.nps}">${s.nps}</td>
 <td class="l" title="${s.weeks.map(money).join(' → ')}">${spark(s.weeks,c)}</td></tr>`;}).join('');}
$('#fReg').addEventListener('change',draw);$('#fQ').addEventListener('input',draw);draw();sortable($('#t'));
"""
    return trang('store-scorecard', 'Store Scorecard', 'Month to date · Dec 1–11, 2026', than, js)


# ── 3. Inventory Health ──────────────────────────────────────────────────────
def inventory_health():
    tuan = [f"W{w}" for w in range(42, 50)]
    hm = []
    for c in CATS:
        goc = {'Fresh produce': 3, 'Dairy & eggs': 6, 'Bakery': 2, 'Meat & seafood': 5}.get(c, R.choice([18, 24, 31, 38, 45]))
        hang = []
        v = goc
        for _ in tuan:
            v = max(1.5, v * (1 + R.uniform(-0.12, 0.14)))
            hang.append(round(v, 1))
        hm.append({'k': c, 'v': hang})
    tuoi = [{'k': '0–30 days', 'v': 1_940_000}, {'k': '31–60 days', 'v': 820_000},
            {'k': '61–90 days', 'v': 365_000}, {'k': '> 90 days', 'v': 214_000}]
    oos = []
    sp = ['Oat milk 1L', 'Free-range eggs 12pk', 'Sourdough loaf', 'Greek yogurt 500g', 'Avocados (4)', 'Cold brew 330ml',
          'Basmati rice 5kg', 'Dish soap 750ml', 'Baby spinach 200g', 'Salmon fillet 400g', 'Granola 500g', 'Sparkling water 12pk']
    for s in sp:
        oos.append({'k': s, 'stores': R.randint(2, 14), 'days': round(R.uniform(1, 6.5), 1),
                    'lost': R.randint(900, 9800), 'cat': R.choice(CATS[:6])})
    oos.sort(key=lambda d: -d['lost'])
    data = {'weeks': tuan, 'hm': hm, 'age': tuoi, 'oos': oos,
            'kpi': {'inv': sum(a['v'] for a in tuoi), 'dos': 21.4, 'dosLw': 22.9, 'oos': 0.031, 'oosLw': 0.027, 'aged': 214_000}}
    than = """
<div class="tiles" id="tiles"></div>
<div class="grid2">
 <div class="card"><div class="hd"><div><h2>Days of supply by category</h2><div class="cap">Weeks 42–49 · stronger color = more stock on hand</div></div><button class="btn" id="b1">Table</button></div>
  <div id="c1"></div><div id="t1" class="tbl hidden"></div>
  <div class="legend" id="lg1" style="margin-top:8px"></div></div>
 <div class="card"><div class="hd"><div><h2>Inventory value by age</h2><div class="cap">At cost, as of Dec 11</div></div><button class="btn" id="b2">Table</button></div>
  <div id="c2"></div><div id="t2" class="tbl hidden"></div></div>
</div>
<div class="card"><h2>Top out-of-stock items</h2><div class="cap">Last 7 days · estimated lost sales · click a column to sort</div>
<table id="t3"><thead><tr><th class="sort l">Item</th><th class="sort l">Category</th><th class="sort">Stores out</th><th class="sort">Avg days out</th><th class="sort">Est. lost sales</th></tr></thead><tbody></tbody></table></div>
"""
    js = "const D=" + json.dumps(data) + r""";
const k=D.kpi;
$('#tiles').innerHTML=[['Inventory at cost',money(k.inv),''],['Days of supply',fmt(k.dos,1),`<span class="up">▼ ${fmt(k.dosLw-k.dos,1)}</span> days vs last week`],
 ['Out-of-stock rate',fmt(k.oos*100,1)+'%',`<span class="down">▲ ${fmt((k.oos-k.oosLw)*100,1)}</span> pts vs last week`],['Aged stock > 90 days',money(k.aged),fmt(k.aged/k.inv*100,1)+'% of inventory']]
 .map(t=>`<div class="tile"><div class="k">${t[0]}</div><div class="v">${t[1]}</div><div class="d">${t[2]}</div></div>`).join('');
/* Heatmap: one blue hue, light → dark by days of stock. */
(function(){const host=$('#c1'),W=host.clientWidth||640,cw=(W-120)/D.weeks.length,ch=26,H=D.hm.length*ch+22;
 const svg=el('svg',{viewBox:`0 0 ${W} ${H}`,width:'100%',height:H,role:'img','aria-label':'Days of supply heatmap'},host);
 const bins=[3,7,14,21,30,40],steps=['--seq-1','--seq-2','--seq-3','--seq-4','--seq-5','--seq-6','--seq-7'];
 const bin=v=>{let i=0;while(i<bins.length&&v>bins[i])i++;return i;};
 D.weeks.forEach((w,j)=>el('text',{x:120+cw*j+cw/2,y:H-6,'text-anchor':'middle'},svg).textContent=w);
 D.hm.forEach((r,i)=>{el('text',{x:112,y:i*ch+ch/2+4,'text-anchor':'end'},svg).textContent=r.k;
  r.v.forEach((v,j)=>{const b=bin(v),c=el('rect',{x:120+cw*j+1,y:i*ch+1,width:cw-2,height:ch-2,rx:3,fill:css(steps[b])},svg);
   c.addEventListener('mousemove',ev=>{c.setAttribute('stroke',css('--text-primary'));showTip(`<b>${r.k}</b><div class="row"><span>${D.weeks[j]}</span><span>${fmt(v,1)} days</span></div>`,ev);});
   c.addEventListener('mouseleave',()=>{c.removeAttribute('stroke');hideTip();});});});
 const lab=['≤3','4–7','8–14','15–21','22–30','31–40','>40'];
 $('#lg1').innerHTML='Days: '+steps.map((s,i)=>`<span><i class="sq" style="background:var(${s})"></i>${lab[i]}</span>`).join('');})();
$('#t1').innerHTML='<table><thead><tr><th>Category</th>'+D.weeks.map(w=>`<th>${w}</th>`).join('')+'</tr></thead><tbody>'+
 D.hm.map(r=>`<tr><td>${r.k}</td>${r.v.map(v=>`<td>${fmt(v,1)}</td>`).join('')}</tr>`).join('')+'</tbody></table>';
tableToggle($('#b1'),$('#c1'),$('#t1'));
/* Stock age: one-hue ordinal scale starting at step 250 so the lightest step stays visible. */
const ord=['--seq-3','--seq-4','--seq-5','--seq-7'];
barH($('#c2'),{label:'Inventory value by age bucket',items:D.age.map((a,i)=>Object.assign({color:ord[i]},a)),fv:money,ml:84,
 tip:a=>`<div class="row"><span>Value at cost</span><span>${money(a.v)}</span></div><div class="row"><span>Share</span><span>${fmt(a.v/k.inv*100,1)}%</span></div>`});
$('#t2').innerHTML='<table><thead><tr><th>Age</th><th>Value</th><th>Share</th></tr></thead><tbody>'+D.age.map(a=>`<tr><td>${a.k}</td><td>${money(a.v)}</td><td>${fmt(a.v/k.inv*100,1)}%</td></tr>`).join('')+'</tbody></table>';
tableToggle($('#b2'),$('#c2'),$('#t2'));
$('#t3 tbody').innerHTML=D.oos.map(o=>`<tr><td>${o.k}</td><td>${o.cat}</td><td data-v="${o.stores}">${o.stores}</td><td data-v="${o.days}">${fmt(o.days,1)}</td><td data-v="${o.lost}">${money(o.lost)}</td></tr>`).join('');
sortable($('#t3'));
"""
    return trang('inventory-health', 'Inventory Health', 'Week 49 · as of Dec 11, 2026', than, js)


BAO_CAO = [
    ('sales-weekly', 'Weekly Sales Review (demo)', sales_weekly),
    ('store-scorecard', 'Store Scorecard (demo)', store_scorecard),
    ('inventory-health', 'Inventory Health (demo)', inventory_health),
]

if __name__ == '__main__':
    os.makedirs(RA, exist_ok=True)
    meta = []
    for ma, ten, f in BAO_CAO:
        html = f()
        p = os.path.join(RA, ma + '.html')
        with open(p, 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(html)
        meta.append({'id': ma, 'title': ten, 'period': KY, 'bytes': len(html.encode('utf-8'))})
        print('%-18s %7d B' % (ma, len(html.encode('utf-8'))))
    with open(os.path.join(RA, 'manifest.json'), 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
