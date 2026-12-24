// webhooks.ts — one message, written the way Telegram, Slack and Microsoft Teams each want it, and posted to a Slack or Teams
// webhook (22.12.2026). Used by alerts.js and telegram.js; the addresses are kept, encrypted, by telegram.js.
//
//   message: { icon, title, lines: [[text, strong?], …runs per line], link: { url, text } }
//
// Slack: an incoming webhook, {"text": mrkdwn}; it answers 200 «ok», or 4xx with a word such as no_service.
// Teams: a webhook made with the Workflows app, an Adaptive Card. The older «Incoming Webhook» connector was switched off by
// Microsoft in May 2026, so its addresses are refused with that explanation instead of failing at the first alert.
// A webhook carries text only: a report goes out as a link, never as a file.
//
// The address IS the password. It is never logged or shown, a redirect is not followed, and only the hosts of Slack and Microsoft
// are accepted, so that this field cannot be used to reach machines inside the network. DIXI_WEBHOOK_HOSTS adds hosts of your own
// that understand Slack's format (Mattermost, Rocket.Chat).

import type { Dict } from '../types/core.js';
const KINDS: Dict = { slack: 'Slack', teams: 'Microsoft Teams' };
const MICROSOFT = /\.(azure\.com|azure\.us|azure\.cn|powerplatform\.com|powerplatform\.us|powerapps\.us|powerautomate\.com|microsoft\.com)$/;
const own = () => String(process.env.DIXI_WEBHOOK_HOSTS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);

/** → '' when the address can be used, otherwise why not. */
function checkUrl(kind: string, text: string) {
  let u; try { u = new URL(String(text || '').trim()); } catch (e) { return 'Paste the full webhook URL, starting with https://.'; }
  const mine = kind === 'slack' && own().includes(u.host.toLowerCase()), h = u.hostname.toLowerCase();
  if (u.username || u.password) return 'The URL must not contain a user name or password.';
  if (mine && /^https?:$/.test(u.protocol)) return '';
  if (u.protocol !== 'https:') return 'The webhook URL must start with https://.';
  if (kind === 'slack') return (h === 'hooks.slack.com' || h === 'hooks.slack-gov.com') && u.pathname.length > 10 ? '' : 'Not a Slack webhook. It looks like https://hooks.slack.com/services/T…/B…/….';
  if (kind === 'teams') {
    if (/(^|\.)webhook\.office\.com$|^outlook\.office(365)?\.com$/.test(h)) return 'This is an old Teams connector, which Microsoft switched off in May 2026. Create a webhook with the Workflows app in Teams.';
    return MICROSOFT.test(h) && u.pathname.length > 10 ? '' : 'Not a Teams webhook. Create it in the channel: ⋯ → Workflows → "Send webhook alerts to a channel".';
  }
  return 'Select Slack or Microsoft Teams.';
}

const html = (v: any) => String(v == null ? '' : v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as Dict<string>)[c]);
// Names and data come from people: no character of theirs may start formatting or a link.
const slack = (v: any) => html(v).replace(/[*`~]/g, '');
const card = (v: any) => String(v == null ? '' : v).replace(/[*`~#]/g, '').replace(/\[/g, '(').replace(/\]/g, ')');
const lines = (m: Dict) => (m.lines || []).filter((l: any) => l && l.length);

function forTelegram(m: Dict) {
  return [`${m.icon ? m.icon + ' ' : ''}<b>${html(m.title)}</b>`].concat(lines(m).map((l: any) => l.map(([t, strong]: [string, boolean]) => (strong ? `<b>${html(t)}</b>` : html(t))).join('')),
    m.link ? [`<a href="${html(m.link.url).replace(/"/g, '&quot;')}">${html(m.link.text)}</a>`] : []).join('\n');
}
function forSlack(m: Dict) {
  const text = [`${m.icon ? m.icon + ' ' : ''}*${slack(m.title)}*`].concat(lines(m).map((l: any) => l.map(([t, strong]: [string, boolean]) => (strong ? `*${slack(t)}*` : slack(t))).join('')),
    m.link ? [`<${html(m.link.url).replace(/\|/g, '%7C')}|${slack(m.link.text).replace(/\|/g, '/')}>`] : []).join('\n');
  return { text: text.slice(0, 3900), unfurl_links: false };
}
function forTeams(m: Dict) {
  const block = (text: any, o: Dict) => Object.assign({ type: 'TextBlock', text: text.slice(0, 2000), wrap: true }, o);
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
    body: [block(`${m.icon ? m.icon + ' ' : ''}${card(m.title)}`, { weight: 'Bolder', size: 'Medium' })]
      .concat(lines(m).map((l: any) => block(l.map(([t, strong]: [string, boolean]) => (strong ? `**${card(t)}**` : card(t))).join(''), { spacing: 'Small' }))),
    actions: m.link ? [{ type: 'Action.OpenUrl', title: String(m.link.text).slice(0, 80), url: m.link.url }] : [] } }] };
}

const SLACK_SAYS = { no_service: 'the webhook was removed or is wrong', no_service_id: 'the webhook is wrong', no_active_hooks: 'the webhook is switched off', invalid_token: 'the webhook is no longer valid',
  channel_is_archived: 'the channel is archived', channel_not_found: 'the channel no longer exists', action_prohibited: 'an administrator of the workspace does not allow it', team_disabled: 'the workspace is switched off' };
/** Post it. Throws an Error with words for people; the address is never part of them. */
async function post(kind: string, url: any, m: any) {
  const why = checkUrl(kind, url); if (why) throw new Error(why);
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000), name = KINDS[kind];
  let r, body = '';
  try {
    r = await fetch(url, { method: 'POST', redirect: 'manual', signal: ac.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(kind === 'slack' ? forSlack(m) : forTeams(m)) });
    body = (await r.text().catch(() => '')).trim().slice(0, 200);
  } catch (e) { throw new Error(ac.signal.aborted ? `${name} did not respond in time.` : `${name} cannot be reached from this server.`); }
  finally { clearTimeout(t); }
  if (r.status >= 200 && r.status < 300) return;
  const word = (/^[a-z_]{3,40}$/.exec(body) || [])[0];
  if (r.status === 429) throw new Error(`${name} is receiving too many messages. Try again later.`);
  throw new Error(`${name}: ${(SLACK_SAYS as Dict)[word!] || word || (r.status === 401 || r.status === 403 ? 'the webhook does not accept messages from outside (in Workflows, the trigger must allow "Anyone")' : r.status === 404 || r.status === 410 ? 'the webhook no longer exists' : `HTTP ${r.status}`)}.`);
}
export { KINDS, checkUrl, forTelegram, forSlack, forTeams, post };
