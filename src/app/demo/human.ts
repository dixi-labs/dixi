// human.ts: a short check before a visitor WITHOUT an account sees a public Dixi page, so that scripts cannot copy it wholesale.
//
// The reverse proxy asks for it per request with `x-dixi-guests: check` (trusted only together with the proxy secret, see
// dixi-auth.js). Signed-in people never meet it, nor do share links, forms or AI connectors: those carry their own permission.
//
// How: the first page is a small one that makes the browser do some arithmetic (find a number whose SHA-256 with our text
// starts with BITS zero bits: a fraction of a second, once a day) and hand in the result. Then a signed cookie lets that
// browser in for 24 hours. No third party, no picture puzzle, nothing about the visitor is stored.
// What it stops: curl, Python, site copiers, link crawlers, anything that does not run JavaScript, and browsers that say they are
// driven by a program. What it does not: a person, or a patient program with a full browser. Whoever can see a page can copy it.

import type { Req, Res } from '../types/core.js';
import crypto = require('node:crypto');

const COOKIE = 'dixi_h', PASS_MS = 24 * 3600 * 1000, SOLVE_MS = 5 * 60 * 1000, BITS = 16;
let KEY = crypto.randomBytes(32);
function init(secret: any) { if (secret && secret.length) KEY = crypto.createHash('sha256').update('dixi-human|').update(secret).digest(); }

const mac = (s: any) => crypto.createHmac('sha256', KEY).update(s).digest('base64url').slice(0, 27);
const sameText = (a: string, b: string) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const may = (req: Req) => crypto.createHash('sha256').update(String(req.headers['user-agent'] || '')).digest('base64url').slice(0, 16);   // a cookie works in the browser that earned it

/** Does this request carry a valid cookie? */
function ok(req: Req, now?: any) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9a-z]+)\\.([\\w-]+)').exec(String(req.headers.cookie || ''));
  return !!m && parseInt(m[1], 36) > (now || Date.now()) && sameText(m[2], mac(`c|${m[1]}|${may(req)}`));
}
const puzzle = (now?: any) => { const p = `${(now || Date.now()).toString(36)}.${crypto.randomBytes(9).toString('base64url')}`; return `${p}.${mac('q|' + p)}`; };
const usedOnce = new Map();                              // each question pays for one cookie
function solved(answer: any, now?: number | undefined) {
  const t = now || Date.now(), m = /^(([0-9a-z]+)\.[\w-]+)\.([\w-]+):(\d{1,12})$/.exec(String(answer || ''));
  if (!m || !sameText(m[3], mac('q|' + m[1])) || usedOnce.has(m[1])) return false;
  const age = t - parseInt(m[2], 36);
  if (!(age >= 0 && age < SOLVE_MS)) return false;
  if (crypto.createHash('sha256').update(String(answer)).digest().readUInt32BE(0) >>> (32 - BITS)) return false;
  if (usedOnce.size > 20000) usedOnce.clear();
  for (const [k, v] of usedOnce) { if (t - v > SOLVE_MS) usedOnce.delete(k); else break; }
  usedOnce.set(m[1], t);
  return true;
}

function page() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Dixi</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F7FB;color:#16123F;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:420px;padding:24px;text-align:center}svg{height:48px}p{margin:14px 0 0;color:#6B6790}b{color:#16123F}.m{fill:#4C3FE0}.k{fill:#fff}
@media(prefers-color-scheme:dark){body{background:#12151d;color:#e6e8ef}p{color:#9aa3b5}b{color:#e6e8ef}.m{fill:#fff}.k{fill:#4C3FE0}}</style></head><body><main>
<svg viewBox="0 0 64 64" role="img" aria-label="Dixi"><path d="M22 8H32A24 24 0 0 1 32 56H4Q12 52 12 42V18Q12 8 22 8Z" class="m"/><rect x="19" y="34" width="7" height="12" rx="2" class="k"/><rect x="29" y="26" width="7" height="20" rx="2" class="k"/><rect x="39" y="18" width="7" height="28" rx="2" fill="#FF6A3D"/></svg>
<p id="t" role="status"><b>Opening Dixi…</b></p><noscript><p>This page needs JavaScript. Please turn it on and reload.</p></noscript></main>
<script>(function(){
var C=${JSON.stringify(puzzle())},B=${BITS},vi=/^vi/i.test(navigator.language||''),T=document.getElementById('t');
function say(e,v){T.textContent=vi?v:e}
if(vi)T.innerHTML='<b>Đang mở Dixi…</b>';
if(navigator.webdriver)return say('Automated browsers cannot open the live demo. Sign in to continue.','Trình duyệt tự động không mở được bản demo. Hãy đăng nhập để tiếp tục.');
var K=[],H=[];(function(){var n=2,c=0;while(c<64){for(var p=1,i=2;i*i<=n;i++)if(n%i===0){p=0;break}if(p){if(c<8)H[c]=(Math.pow(n,.5)%1*4294967296)|0;K[c++]=(Math.pow(n,1/3)%1*4294967296)|0}n++}})();
var W=new Int32Array(64);
function first(s){var l=s.length,n=((l+8)>>6)+1,M=new Int32Array(n*16),i,j,h=H.slice();for(i=0;i<l;i++)M[i>>2]|=s.charCodeAt(i)<<(24-(i&3)*8);M[l>>2]|=128<<(24-(l&3)*8);M[n*16-1]=l*8;
for(j=0;j<n*16;j+=16){var a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],k=h[7];for(i=0;i<64;i++){if(i<16)W[i]=M[j+i];else{var x=W[i-15],y=W[i-2];W[i]=(((x>>>7|x<<25)^(x>>>18|x<<14)^x>>>3)+W[i-7]+((y>>>17|y<<15)^(y>>>19|y<<13)^y>>>10)+W[i-16])|0}
var t1=(k+((e>>>6|e<<26)^(e>>>11|e<<21)^(e>>>25|e<<7))+((e&f)^(~e&g))+K[i]+W[i])|0,t2=(((a>>>2|a<<30)^(a>>>13|a<<19)^(a>>>22|a<<10))+((a&b)^(a&c)^(b&c)))|0;k=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0}
h=[(h[0]+a)|0,(h[1]+b)|0,(h[2]+c)|0,(h[3]+d)|0,(h[4]+e)|0,(h[5]+f)|0,(h[6]+g)|0,(h[7]+k)|0]}return h[0]>>>0}
var n=0;(function go(){var end=Date.now()+40;while(Date.now()<end)for(var i=0;i<200;i++,n++)if(!(first(C+':'+n)>>>(32-B)))return send(C+':'+n);setTimeout(go,0)})();
function send(a){fetch(location.href,{method:'POST',headers:{'x-dixi-answer':a},credentials:'same-origin'}).then(function(r){if(r.status===204)location.reload();else fail()}).catch(fail)}
function fail(){say('This check did not work. Allow cookies, then reload the page.','Chưa kiểm tra được. Hãy cho phép cookie rồi tải lại trang.')}
})();</script></body></html>`;
}

/** Answers the request when the visitor has not passed yet. Returns true when it did. */
function handle(req: Req, res: Res) {
  const p = String(req.url || '').split('?')[0];
  if (p === '/healthz' || p.startsWith('/_dixi/')) return false;
  const send = (code: number, type: string, body: string, extra?: any) => { res.writeHead(code, Object.assign({ 'content-type': type, 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' }, extra)); res.end(body); return true; };
  if (req.method === 'POST' && req.headers['x-dixi-answer']) {
    req.resume();
    const sfs = String(req.headers['sec-fetch-site'] || 'same-origin');
    if (sfs !== 'same-origin' || !solved(req.headers['x-dixi-answer'])) return send(403, 'application/json', '{"error":"Reload the page and try again."}');
    const until = (Date.now() + PASS_MS).toString(36);
    const https = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
    return send(204, 'text/plain', '', { 'set-cookie': `${COOKIE}=${until}.${mac(`c|${until}|${may(req)}`)}; Path=/; Max-Age=${PASS_MS / 1000}; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}` });
  }
  if (ok(req)) return false;
  req.resume();
  // Pages get the check; scripts, data and everything else a plain refusal.
  if (req.method === 'GET' && /text\/html/.test(String(req.headers.accept || '')))
    return send(403, 'text/html; charset=utf-8', page(), { 'x-frame-options': 'SAMEORIGIN', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
  return send(401, 'application/json', '{"error":"Reload the page to continue."}');
}

export { init, handle, ok, puzzle, solved, BITS, COOKIE };
