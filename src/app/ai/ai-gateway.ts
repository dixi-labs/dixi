// ai-gateway.ts — the only place where the Dixi server calls an AI (the AI assistant design notes). Off until an admin connects a
// provider with a key of their own: Claude, OpenAI, or an address that speaks OpenAI's format (vLLM, Ollama, another provider).
//
//   start({ system, tools, text }) → talk;  await talk.send(signal) → { calls: [{ id, name, input }], text };
//   talk.results([{ id, content, error }]) · talk.say(text)     then send() again. The history stays in here and is only added to.
//
// The key: encrypted with DIXI_SECRET_KEY (connectors.js), never logged, never sent to a browser again. Another address or another
// provider needs the key again, so that nobody can have Dixi send a saved key to a machine of theirs. DIXI_AI_KEY in .env wins
// over the screen. Addresses inside the network must be named in DIXI_AI_HOSTS; redirects are never followed.
// The money: every call is counted, in dollars when the price is known, else in tokens. At the monthly limit nothing is called.

import type { Dict } from '../types/core.js';
import dnsModule = require('node:dns');
const dns = dnsModule.promises;
import fs = require('node:fs');
import net = require('node:net');
import path = require('node:path');
import atomic = require('../lib/atomic.js');
import { encrypt, decrypt } from '../datasources/connectors.js';
import { mail } from '../lib/http-util.js';

const PROVIDERS: Dict = { claude: { name: 'Claude', url: 'https://api.anthropic.com' }, openai: { name: 'OpenAI', url: 'https://api.openai.com/v1' }, compatible: { name: 'OpenAI-compatible', url: '' } };
/** Dollars per million tokens in and out, list prices of December 2026. An admin can enter others. */
const PRICES: Dict = { 'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-opus-5': [5, 25], 'claude-sonnet-5-6': [2, 10], 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'claude-haiku-4-5': [1, 5],
  'claude-fable-5-2': [8, 40], 'claude-opus-4-8': [5, 25], 'claude-opus-4-7': [5, 25], 'claude-opus-4-6': [5, 25], 'claude-sonnet-4-6': [3, 15] };
const DEFAULTS = { limitUsd: 20, limitTokens: 5000000, perDay: 30 };
const MAX_OUT = 8000, CALL_MS = 45000;
let ctx: any = null, book: Dict = {}, use: Dict = {}, lastFault: any = null;

const bookFile = () => path.join(ctx.DATA, 'ai.json'), useFile = () => path.join(ctx.DATA, 'ai-usage.json');
const load = (f: any) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') console.log(`[ai] ${path.basename(f)} cannot be read: ${e.message}`); return {}; } };
function change(o: any) { const n = Object.assign({}, book, o); Object.keys(n).forEach((k) => n[k] === undefined && delete n[k]); atomic.writeFile(bookFile(), JSON.stringify(n, null, 1), { mode: 0o600 }); book = n; }
function init(c: Dict) { ctx = c; book = load(bookFile()); use = load(useFile()); }

/** Words for an admin (`message`) and what kind of trouble it is; viewers only read that the assistant is not available. */
const trouble = (kind: string, message: string | undefined) => Object.assign(new Error(message), { trouble: kind });

// ── which provider ──────────────────────────────────────────────────────────────────────────────
const fromEnv = () => !!String(process.env.DIXI_AI_KEY || '').trim();
/** What is used now: { provider, url, model, key }, or null. */
function active() {
  if (fromEnv()) {
    const provider = String(process.env.DIXI_AI_PROVIDER || 'claude').trim().toLowerCase(); if (!Object.hasOwn(PROVIDERS, provider)) return null;
    return { provider, url: String(process.env.DIXI_AI_BASE_URL || PROVIDERS[provider].url).trim().replace(/\/+$/, ''), model: String(process.env.DIXI_AI_MODEL || '').trim() || book.model || '', key: process.env.DIXI_AI_KEY!.trim() };
  }
  if (!book.key) return null;
  try { return { provider: book.provider, url: book.url, model: book.model || '', key: decrypt(book.key).key }; } catch (e) { lastFault = { kind: 'key', text: 'The saved key cannot be decrypted. Enter it again.', at: Date.now() }; return null; }
}
const effortOf = (model: any) => !!((book.models || []).find((m: Dict) => m.id === model) || {} as Dict).effort;
const on = () => !book.off && !!book.ask && !!active() && !!active()!.model;

const own = () => String(process.env.DIXI_AI_HOSTS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
const isPrivate = (ip: string) => (net.isIPv6(ip) ? /^(::1?$|f[cde]|::ffff:)/i.test(ip) : /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip));
/** → '' when Dixi may call this address, otherwise why not. */
async function checkUrl(text: any) {
  let u; try { u = new URL(text); } catch (e) { return 'Enter the full address, for example https://ai.example.com/v1.'; }
  if (u.username || u.password || u.search || u.hash) return 'The address must not contain a user name, a password or parameters.';
  if (own().includes(u.host.toLowerCase())) return /^https?:$/.test(u.protocol) ? '' : 'The address must start with https:// or http://.';
  if (u.protocol !== 'https:') return `The address must start with https://. For a server inside your network, add ${u.host} to DIXI_AI_HOSTS in .env.`;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : await dns.lookup(host, { all: true }).then((l) => l.map((x) => x.address), () => []);
  if (!ips.length) return `${host} cannot be found from this server.`;
  return ips.some(isPrivate) ? `${u.host} is inside your network. Add it to DIXI_AI_HOSTS in .env to allow it.` : '';
}

// ── the providers ───────────────────────────────────────────────────────────────────────────────
let sdk: any = null;
const claude = (a: Dict) => { sdk = sdk || (require('@anthropic-ai/sdk') as typeof import('@anthropic-ai/sdk')); return new sdk.Anthropic({ apiKey: a.key, authToken: null, baseURL: a.url, maxRetries: 1, timeout: CALL_MS, fetchOptions: { redirect: 'error' } }); };
/** An error of the provider in words. */
function explain(e: Dict, a: Dict, signal?: any) {
  if (e.trouble) return e;
  const name = PROVIDERS[a.provider].name, s = e.status || 0, text = String((e.error && e.error.error && e.error.error.message) || e.said || '').split(a.key).join('…').slice(0, 200);
  if (signal && signal.aborted) return trouble('slow', `${name} did not answer in time.`);
  if (/credit balance|insufficient_quota|billing/i.test(text) || s === 402) return trouble('credit', `${name}: the account has no credit left.`);
  if (s === 401 || s === 403) return trouble('key', `${name} refused the key${text ? `: ${text}` : '.'}`);
  if (s === 404) return trouble('model', `${name} does not know the address or the model${text ? `: ${text}` : '.'}`);
  if (s === 429 || s === 529) return trouble('busy', `${name} is receiving too many requests. Try again later.`);
  if (s >= 500) return trouble('busy', `${name} has a problem (HTTP ${s}).`);
  if (s) return trouble('request', `${name} refused the request (HTTP ${s})${text ? `: ${text}` : '.'}`);
  return trouble('network', `${name} cannot be reached from this server.`);
}
async function ask(a: Dict, p: string, body?: any, signal?: any) {
  const stop = AbortSignal.timeout(CALL_MS), both = signal ? AbortSignal.any([signal, stop]) : stop; let r, text;
  try {
    r = await fetch(a.url + p, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: both, headers: Object.assign({ authorization: `Bearer ${a.key}` } as Dict<string>, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    text = await r.text();
  } catch (e) { throw explain({}, a, both); }
  let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
  if (r.status !== 200 || !j) throw explain({ status: r.status === 200 ? 404 : r.status, said: j && j.error && (j.error.message || (typeof j.error === 'string' ? j.error : '')) }, a, both);
  return j;
}
/** Models the key may use: [{ id, name, effort }], the ones that cannot hold a conversation left out. */
async function modelsOf(a: Dict) {
  if (a.provider === 'claude') {
    const out: any[] = [];
    try { for await (const m of claude(a).models.list()) { out.push({ id: m.id, name: m.display_name || m.id, effort: !!(m.capabilities && m.capabilities.effort && m.capabilities.effort.supported) }); if (out.length >= 100) break; } } catch (e) { throw explain(e, a); }
    return out;
  }
  const j = await ask(a, '/models');
  return (Array.isArray(j.data) ? j.data : []).map((m: Dict) => String(m.id || '')).filter((id: string) => id && !/embed|whisper|tts|dall-e|image|moderation|realtime|audio|transcribe|rerank/i.test(id)).sort().slice(0, 200).map((id: string) => ({ id, name: id, effort: false }));
}

function talkClaude(a: Dict, o: Dict) {
  const messages: Dict[] = [{ role: 'user', content: o.text }], client = claude(a);
  const body: Dict = { model: a.model, max_tokens: MAX_OUT, system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }], tools: o.tools.map((t: Dict) => ({ name: t.name, description: t.description, input_schema: t.schema })), messages };
  if (effortOf(a.model)) body.output_config = { effort: 'medium' };
  return {
    async send(signal: any) {
      let r; try { r = await client.messages.create(body, { signal }); } catch (e) { throw explain(e, a, signal); }
      const u = r.usage || {}; spend(a, (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25, u.output_tokens || 0, u.cache_read_input_tokens || 0, o.meter);
      if (r.stop_reason === 'refusal') throw trouble('refused', 'The AI declined to answer this question.');
      // Any other stop can cut a call off in the middle: its input must not be used.
      if (r.stop_reason !== 'tool_use' && r.stop_reason !== 'end_turn') throw trouble('cut', `The answer of the AI was cut off (${r.stop_reason}).`);
      if (r.content.length) messages.push({ role: 'assistant', content: r.content });
      return { calls: r.content.filter((b: Dict) => b.type === 'tool_use').map((b: Dict) => ({ id: b.id, name: b.name, input: b.input })), text: r.content.filter((b: Dict) => b.type === 'text').map((b: Dict) => b.text).join('\n') };
    },
    results(list: any[]) { messages.push({ role: 'user', content: list.map((x: Dict) => ({ type: 'tool_result', tool_use_id: x.id, content: x.content, is_error: !!x.error })) }); },
    say(text: string) { const l = messages[messages.length - 1]; if (l.role === 'user' && typeof l.content === 'string') l.content += '\n\n' + text; else messages.push({ role: 'user', content: text }); }
  };
}
function talkOpenai(a: Dict, o: Dict) {
  const messages: Dict[] = [{ role: 'system', content: o.system }, { role: 'user', content: o.text }];
  const body = { model: a.model, messages, tools: o.tools.map((t: Dict) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })), [a.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens']: MAX_OUT };
  return {
    async send(signal: any) {
      const j = await ask(a, '/chat/completions', body, signal), c = (j.choices || [])[0], m = c && c.message, u = j.usage || {}, cached = (u.prompt_tokens_details || {} as Dict).cached_tokens || 0;
      spend(a, (u.prompt_tokens || 0) - cached, u.completion_tokens || 0, cached, o.meter);
      if (!m) throw trouble('request', `${PROVIDERS[a.provider].name} sent an answer that Dixi cannot read.`);
      if (m.refusal || c.finish_reason === 'content_filter') throw trouble('refused', 'The AI declined to answer this question.');
      if (c.finish_reason === 'length') throw trouble('cut', 'The answer of the AI was cut off (length).');
      const calls = (m.tool_calls || []).filter((t: Dict) => t.function).map((t: Dict) => { let input = null; try { input = JSON.parse(t.function.arguments || '{}'); } catch (e) { /* said to the AI */ } return { id: t.id, name: t.function.name, input }; });
      messages.push(Object.assign({ role: 'assistant', content: m.content || '' }, calls.length ? { tool_calls: m.tool_calls } : {}));
      return { calls, text: m.content || '' };
    },
    results(list: any[]) { list.forEach((x: Dict) => messages.push({ role: 'tool', tool_call_id: x.id, content: x.content })); },
    say(text: any) { messages.push({ role: 'user', content: text }); }
  };
}
function begin(a: Dict, o: Dict) { return a.provider === 'claude' ? talkClaude(a, o) : talkOpenai(a, o); }
/** A conversation for one question. o.meter collects { in, out, usd, calls } of it. Throws when the assistant is off or out of money. */
function start(o: any) {
  const a = on() ? active() : null; if (!a) throw trouble('off', 'The AI assistant is off.');
  const t = begin(a, o);
  return Object.assign({}, t, { async send(signal: any) {
    if (spent().full) throw trouble('limit', 'The monthly limit for the AI assistant is reached.');
    try { const r = await t.send(signal); lastFault = null; return r; } catch (e) { if (['key', 'credit', 'model', 'network', 'request'].includes(e.trouble)) { lastFault = { kind: e.trouble, text: e.message, at: Date.now() }; console.log(`[ai] ${e.message}`); } throw e; }
  } });
}

// ── money ───────────────────────────────────────────────────────────────────────────────────────
function priceOf(a: Dict) { if (book.price) return book.price; const p = a.provider === 'claude' && PRICES[a.model.replace(/-\d{8}$/, '')]; return p ? { in: p[0], out: p[1] } : null; }
function today() {
  const d = ctx.today(), m = d.slice(0, 7);
  if (use.month !== m) use = { month: m, in: 0, out: 0, usd: 0, questions: 0, before: Object.fromEntries(Object.entries<any>(Object.assign({}, use.before, use.month ? { [use.month]: { in: use.in, out: use.out, usd: use.usd, questions: use.questions } } : {})).sort().slice(-12)) };
  if (use.day !== d) Object.assign(use, { day: d, people: {} as Dict });
  return use;
}
function saveUse() { try { atomic.writeFile(useFile(), JSON.stringify(use), { mode: 0o600 }); } catch (e) { console.log(`[ai] usage could not be saved: ${e.message}`); } }
function spend(a: Dict, input: number, output: number, cached: number, meter: Dict) {
  const u = today(), p = priceOf(a), usd = p ? (input * p.in + cached * p.in * 0.1 + output * p.out) / 1e6 : 0, all = Math.round(input + cached);
  u.in += all; u.out += output; u.usd += usd; saveUse();
  if (meter) { meter.in = (meter.in || 0) + all; meter.out = (meter.out || 0) + output; meter.usd = (meter.usd || 0) + usd; meter.calls = (meter.calls || 0) + 1; meter.model = a.model; }
}
/** This month: { usd, tokens, questions, limit, unit, full } */
function spent() {
  const u = today(), a = active(), money = !!(a && priceOf(a)), limit = money ? book.limitUsd ?? DEFAULTS.limitUsd : book.limitTokens ?? DEFAULTS.limitTokens, tokens = u.in + u.out;
  return { month: u.month, usd: u.usd, tokens, questions: u.questions, unit: money ? 'usd' : 'tokens', limit, full: (money ? u.usd : tokens) >= limit, before: u.before || {} };
}
const perDay = () => book.perDay ?? DEFAULTS.perDay;
const left = (email: string) => Math.max(0, perDay() - (today().people[mail(email)] || 0));
/** One question of a person. false = no questions left today. */
function take(email: string) { if (!left(email)) return false; const u = today(); u.people[mail(email)] = (u.people[mail(email)] || 0) + 1; u.questions++; saveUse(); return true; }

// ── settings (admins; checked by assistant.js) ──────────────────────────────────────────────────
function settings() {
  const a = active(), env = fromEnv(), p = a && priceOf(a);
  return { connected: !!a, env, envModel: env && !!String(process.env.DIXI_AI_MODEL || '').trim(), secretKey: !!process.env.DIXI_SECRET_KEY, provider: a ? a.provider : '', providerName: a ? PROVIDERS[a.provider].name : '', url: a ? a.url : '', model: a ? a.model : '', models: book.models || [],
    providers: Object.entries(PROVIDERS).map(([id, x]) => ({ id, name: x.name })), ask: !!book.ask, off: !!book.off, on: on(), perDay: perDay(), price: p, ownPrice: !!book.price, spent: spent(), limitUsd: book.limitUsd ?? DEFAULTS.limitUsd, limitTokens: book.limitTokens ?? DEFAULTS.limitTokens, fault: lastFault, by: book.by || '', at: book.at || 0 };
}
const said = (m: string | undefined) => Object.assign(new Error(m), { user: true });
/** Try the key; only a key that works is saved. */
async function connect(b: Dict, by: string) {
  if (fromEnv()) throw said('The key is set in .env (DIXI_AI_KEY). Change it there.');
  if (!process.env.DIXI_SECRET_KEY) throw said('Set DIXI_SECRET_KEY in .env first. Without it the key could not be stored encrypted.');
  const provider = String(b.provider || ''), key = String(b.key || '').trim(); if (!Object.hasOwn(PROVIDERS, provider)) throw said('Select a provider.');
  if (!key && provider !== 'compatible') throw said('Paste the API key.'); if (key.length > 500 || /\s/.test(key)) throw said('This does not look like an API key.');
  const url = provider === 'compatible' ? String(b.url || '').trim().replace(/\/+$/, '') : PROVIDERS[provider].url;
  if (provider === 'compatible') { const why = await checkUrl(url); if (why) throw said(why); }
  const a = { provider, url, key: key || 'none', model: '' }; let models: any[] = [];
  // Some servers of the compatible kind have no list of models: then the name is typed, and trying the model checks the rest.
  try { models = await modelsOf(a); } catch (e) { if (!(provider === 'compatible' && e.trouble === 'model')) throw said(e.message); }
  change({ provider, url, key: encrypt({ key: a.key }), models, model: undefined, price: undefined, ask: false, by: mail(by), at: Date.now() }); lastFault = null;
}
const TRY = { name: 'ready', description: 'Report that you can use tools.', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } };
/** Can this model use tools? One short paid call. */
async function tryModel(model: string) {
  const a = active(); if (!a) throw said('Connect a provider first.');
  let r; try { r = await begin(Object.assign({}, a, { model }), { system: 'You check a connection.', tools: [TRY], text: 'Call the tool "ready" with ok = true. Write nothing else.' }).send(AbortSignal.timeout(CALL_MS)); } catch (e) { throw said(e.message); }
  if (!r.calls.some((c: Dict) => c.name === 'ready')) throw said(`${model} answered, but did not use the tool it was given. The assistant needs a model that can use tools.`);
}
const amount = (v: any, name: string, max: number) => { const n = Number(v); if (!isFinite(n) || n < 0 || n > max) throw said(`${name} must be a number between 0 and ${max.toLocaleString('en-US')}.`); return n; };
async function set(b: any, by: string) {
  const n: Dict = {};
  if (b.model !== undefined) {
    const model = String(b.model).trim(); if (!/^[\w.:/@-]{1,120}$/.test(model)) throw said('Select a model.');
    if (fromEnv() && process.env.DIXI_AI_MODEL) throw said('The model is set in .env (DIXI_AI_MODEL). Change it there.');
    if (model !== (active() || {} as Dict).model) { await tryModel(model); n.model = model; n.price = undefined; }
  }
  if (b.price !== undefined) n.price = b.price ? { in: amount(b.price.in, 'The price of input', 1000), out: amount(b.price.out, 'The price of output', 1000) } : undefined;
  if (b.limitUsd !== undefined) n.limitUsd = amount(b.limitUsd, 'The monthly limit', 1e6);
  if (b.limitTokens !== undefined) n.limitTokens = Math.round(amount(b.limitTokens, 'The monthly limit', 1e12));
  if (b.perDay !== undefined) n.perDay = Math.round(amount(b.perDay, 'Questions per person', 10000));
  if (b.off !== undefined) n.off = !!b.off;
  if (b.ask !== undefined) { if (b.ask && !(n.model || (active() || {} as Dict).model)) throw said('Select a model first.'); n.ask = !!b.ask; }
  change(Object.assign(n, { by: mail(by), at: Date.now() }));
}
/** The list again, for a key from .env or a new model of the provider. */
async function refreshModels() { const a = active(); if (!a) throw said('Connect a provider first.'); try { change({ models: await modelsOf(a) }); } catch (e) { throw said(e.message || String(e)); } }
/** Removes the key and switches the assistant off. */
function disconnect(by: string) { if (fromEnv()) throw said('The key is set in .env (DIXI_AI_KEY). Remove it there.'); change({ provider: undefined, url: undefined, key: undefined, models: undefined, model: undefined, price: undefined, ask: false, by: mail(by), at: Date.now() }); lastFault = null; }

/** For Health: something only an admin can repair. */
function issues() {
  if (!book.ask || book.off) return [];
  const out: any[] = [], s = spent(), a = active();
  if (lastFault) out.push({ key: 'ai:fault', sev: 'warn', kind: 'ai', action: 'none', at: lastFault.at, title: 'The AI assistant does not work', detail: lastFault.text });
  if (a && s.full) out.push({ key: 'ai:limit', sev: 'warn', kind: 'ai', action: 'none', at: Date.now(), title: 'The AI assistant has reached its monthly limit', detail: 'It answers again next month, or when the limit in Settings → AI assistant is raised.' });
  return out;
}
export { init, on, start, take, left, perDay, spent, settings, connect, set, refreshModels, disconnect, issues, checkUrl, trouble };
