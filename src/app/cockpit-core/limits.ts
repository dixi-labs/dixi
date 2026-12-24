// cockpit-core/limits.ts — about this installation: its version, a newer release, and what limits its growth.

import type { Dict } from '../types/core.js';
import extensions = require('../extensions.js');
import versionInfo = require('../system/version.js');
import { ctx } from './books.js';
import { editorList } from './access.js';

function appVersion() { return versionInfo.version(); }
const isSampleReport = (id: string) => /^sample-/.test(String(id || ''));
/** The refusal message of an extension hook (beforeCreateReport / beforeGrantEdit), or '' when it is allowed. The context
 *  carries what a limit needs: published reports (not previews or samples) and the people who can edit today. */
function refusal(hook: string, extra: Dict) {
  if (!extensions.has(hook)) return '';
  const reports = ctx.REPORTS.filter((r: Dict) => !r.preview && !isSampleReport(r.id)).map((r: Dict) => r.id);
  return extensions.refusal(hook, Object.assign({ reports, editors: editorList() }, extra));
}
// ── «A new version is available» (15.12.2026) ─────────────────────────────────────────────────────────────
// Self-hosted installs stay on the version they installed, keeping any hole a later version fixed. Once a day the server
// reads a small public file (DIXI_UPDATE_URL, default https://usedixi.com/version.json: { version, released, notes, url })
// and admins see a notice when it is newer. Sends nothing about the install (a plain GET). DIXI_UPDATE_CHECK=0 turns it off
// (servers without internet simply never see the notice).
let newRelease: any = null, newReleaseAt = 0;
const versionParts = (v: any) => String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
function isNewer(a: any, b: any) { const x = versionParts(a), y = versionParts(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
function checkRelease() {
  if (process.env.DIXI_UPDATE_CHECK === '0' || Date.now() - newReleaseAt < 24 * 3600000) return;
  newReleaseAt = Date.now();
  const url = process.env.DIXI_UPDATE_URL || 'https://usedixi.com/version.json';
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
  fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && /^\d+\.\d+\.\d+/.test(String(j.version || ''))) {
      newRelease = { version: String(j.version).slice(0, 20), released: String(j.released || '').slice(0, 10), notes: String(j.notes || '').slice(0, 600), url: String(j.url || '').slice(0, 300) };
    }
  }).catch(() => { /* offline install: no notice */ }).finally(() => clearTimeout(timer));
}
function updateInfo() {
  checkRelease();
  const cur = appVersion().version;
  return newRelease && cur && isNewer(newRelease.version, cur) ? Object.assign({ current: cur }, newRelease) : null;
}


export { appVersion, updateInfo, refusal };
