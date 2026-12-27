// lib/appnet.ts — an app may not talk to other addresses. A report is only read, but into an app people type things, and its page could send them
// anywhere. So the browser is told to refuse every request of an app, except to the addresses an admin allowed for it (items.json: hosts).
//
// What this does not stop: a link that opens another page. People see that happen, and an app may need it (a form, a help page).
// Pure: used by the cockpit (items.ts), the route of a report and share links (the header), and the review of a draft.

const MAX_HOSTS = 10;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$/;

/** What an admin typed, as addresses: https only, without a path. A list, or text with commas or spaces between. */
function clean(v: unknown): { hosts: string[]; error?: string } {
  const typed = (Array.isArray(v) ? v.map(String) : String(v || '').split(/[\s,;]+/)).map((s) => s.trim()).filter(Boolean), hosts: string[] = [];
  for (const s of typed) {
    let u: URL | null = null;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/:]+:\d+(\/|$)/.test(s) ? s : 'https://' + s); } catch { /* said below */ }
    if (!u || u.protocol !== 'https:' || u.username || !HOST_RE.test(u.hostname)) return { hosts: [], error: `Not an address an app may use: ${s.slice(0, 80)}. Enter it like https://api.example.com.` };
    if (!hosts.includes(u.origin)) hosts.push(u.origin);
  }
  return hosts.length > MAX_HOSTS ? { hosts: [], error: `At most ${MAX_HOSTS} addresses for one app.` } : { hosts };
}

/** The directives for the page of an app. Its own code, styles and pictures are inside the file, so those stay allowed. */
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

export = { clean, policy, uses, blocked, MAX_HOSTS };
