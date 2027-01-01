// lib/appnet.ts — a page that may not talk to other addresses: every app (people type things into it), every draft, and every report that an AI
// or the dixi command sent. Such a page holds data, and it could send that data anywhere. So the browser is told to refuse every request it
// makes, except to the addresses an admin allowed for it (items.json: hosts). Which pages are closed is decided in cockpit-core/items.ts.
//
// What this does not stop: a link that opens another page. People see that happen, and an app may need it (a form, a help page). Nor WebRTC,
// <link rel=preconnect> and <script type=speculationrules>: Chrome and Edge let them through, whatever the header says (measured 01.01.2027). So a package that an AI or the dixi command sends is refused when its page has one of them (`unstoppable`). The last one
// does nothing in a frame, and a closed page always stands in one (lib/closedframe.ts).
// Pure: used by the cockpit (items.ts), the route of a report and share links (the header), and the review of a draft.

const MAX_HOSTS = 10;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$/;

/** What an admin typed, as addresses: https only, without a path. A list, or text with commas or spaces between. */
function clean(v: unknown): { hosts: string[]; error?: string } {
  const typed = (Array.isArray(v) ? v.map(String) : String(v || '').split(/[\s,;]+/)).map((s) => s.trim()).filter(Boolean), hosts: string[] = [];
  for (const s of typed) {
    let u: URL | null = null;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/:]+:\d+(\/|$)/.test(s) ? s : 'https://' + s); } catch { /* said below */ }
    if (!u || u.protocol !== 'https:' || u.username || !HOST_RE.test(u.hostname)) return { hosts: [], error: `Not an address Dixi can allow: ${s.slice(0, 80)}. Enter it like https://api.example.com.` };
    if (!hosts.includes(u.origin)) hosts.push(u.origin);
  }
  return hosts.length > MAX_HOSTS ? { hosts: [], error: `At most ${MAX_HOSTS} addresses for one app or report.` } : { hosts };
}

/** The directives for a closed page. Its own code, styles and pictures are inside the file, so those stay allowed. */
function policy(hosts: string[]): string {
  const more = hosts.map((h) => ' ' + h).join(''), sockets = hosts.map((h) => ' ' + h.replace(/^https:/, 'wss:')).join('');
  return `default-src 'unsafe-inline' 'unsafe-eval' data: blob:${more}; connect-src data: blob:${more}${sockets}; frame-src ${more.trim() || "'none'"}; form-action ${more.trim() || "'none'"}`;
}

/** The addresses a page loads something from or sends something to, as far as its text shows. Links do not count: they still open. */
const USES = [
  /<(?:script|img|iframe|source|video|audio|embed|input|form)\b[^>]*?\s(?:src|srcset|poster|action)\s*=\s*["']?((?:https?:)?\/\/[^\s"'<>]+)/gi,
  /<link\b[^>]*?\shref\s*=\s*["']?((?:https?:)?\/\/[^\s"'<>]+)/gi,
  /(?:url\(\s*["']?|@import\s+["'])((?:https?:)?\/\/[^\s"')]+)/gi,
  /\b(?:fetch|import|importScripts|sendBeacon|WebSocket|EventSource|Worker)\s*\(\s*["'`]((?:https?|wss?):\/\/[^\s"'`]+)/g,
  /\bfrom\s*["']((?:https?:)\/\/[^\s"']+)/g,
  /\.(?:src|action)\s*=\s*["'`]((?:https?:)?\/\/[^\s"'`]+)/g,
  /\.(?:open|get|post|put|ajax)\(\s*(?:["'][A-Z]+["']\s*,\s*)?["'`]((?:https?|wss?):\/\/[^\s"'`]+)/g,
];
function uses(html: string): string[] {
  const out = new Set<string>();
  for (const re of USES) for (const m of html.matchAll(re)) {
    try { out.add(new URL(m[1].replace(/^\/\//, 'https://').replace(/^ws/, 'http')).host.toLowerCase()); } catch { /* half an address */ }
    if (out.size >= 20) break;
  }
  return [...out].sort();
}
/** Of those, the ones that will not work. */
const blocked = (html: string, hosts: string[]): string[] => uses(html).filter((h) => !hosts.includes('https://' + h));

/** What gets past the header in a page, by name; [] = nothing. Read from the text, after escapes and 'pre' + 'connect' are put together.
 *  A link counts where it has the word as its `rel`, or where the word stands alone in quotes; React has it in its own code, as f("preconnect"). */
function unstoppable(html: string): string[] {
  const text = html.replace(/\\u00([0-9a-f]{2})|\\u\{0*([0-9a-f]{2})\}|\\x([0-9a-f]{2})|&#x0*([0-9a-f]{2});?|&#0*(\d{2,3});?/gi,
    (_, a, b, c, d, e) => String.fromCharCode(e ? Number(e) : parseInt(a || b || c || d, 16))).replace(/["'`]\s*\+\s*["'`]/g, '');
  const out = /RTCPeerConnection/.test(text) ? ['WebRTC (RTCPeerConnection)'] : [];
  if (/speculationrules/i.test(text)) out.push('<script type="speculationrules">');
  const link = (word: string) => out.push(`<link rel="${word.toLowerCase()}">`);
  for (const m of text.matchAll(/(?:\brel\\?["'`]?\s{0,20}\]?\s{0,20}[:=,]|\brelList\b.{0,20}?\()\s{0,20}\\?["'`]?(?:\\[nrtf]|[\w\s-]){0,60}?(preconnect|dns-prefetch)\b/gi)) link(m[1]);
  for (const m of text.matchAll(/(\w\()?\\?(["'`])(?:\\[nrtf]|\s){0,20}(preconnect|dns-prefetch)(?:\\[nrtf]|\s){0,20}\\?\2/gi)) if (!m[1]) link(m[3]);
  return [...new Set(out)];
}

export = { clean, policy, uses, blocked, unstoppable, MAX_HOSTS };
