// Settings → Branding (branding.js): colours derived from one main colour, the top bar, and what is refused.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const br = require('../system/branding.js');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-branding-'));
br.init({ DATA, isAdmin: () => true });
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test('text on the main colour is readable: dark ink on pale colours, white on dark ones', () => {
  assert.equal(br.ink('#ffd84d'), '#16123f');
  assert.equal(br.ink('#0e7c66'), '#ffffff');
});

test('nothing saved: no extra CSS, defaults from the environment', () => {
  assert.equal(br.css(false), '');
  assert.equal(br.name(), process.env.APP_TITLE || 'Dixi');
  assert.equal(br.color(), '');
});

test('a saved colour sets the brand variables for light and dark, and the top bar follows it', () => {
  fs.writeFileSync(path.join(DATA, 'branding.json'), JSON.stringify({ color: '#ffd84d', header: 'color' }));
  br.init({ DATA, isAdmin: () => true });
  const c = br.css(false);
  assert.match(c, /--brand:#ffd84d;--brand-ink:#16123f/);
  assert.match(c, /prefers-color-scheme:dark/);
  assert.match(c, /header\{background:#ffd84d;color:#16123f\}/, 'a pale colour gets dark text in the top bar');
  assert.doesNotMatch(br.css(true), /header\{/, 'pages inside the app frame have no top bar');
  assert.match(c, /header\{--logo-body:#4C3FE0/, 'the white Dixi logo would vanish on a pale bar');
  assert.match(br.builderCss(), /\.bar\{--logo-body:#4C3FE0/);
  fs.writeFileSync(path.join(DATA, 'branding.json'), JSON.stringify({ color: '#0e7c66', header: 'color' }));
  br.init({ DATA, isAdmin: () => true });
  assert.doesNotMatch(br.css(false), /--logo-body/, 'on a dark bar the logo stays white');
});

test('the brand color of the organization: from Settings, then from its own theme file; the color of Dixi in the file every image ships is not one', () => {
  const ours = fs.readFileSync(path.join(__dirname, '../brand/theme.css'), 'utf8'); assert.match(ours, /--brand:#4C3FE0/);
  assert.equal(br.brandOf('', ours), ''); assert.equal(br.brandOf('', ''), ''); assert.equal(br.brandOf('', ':root{--brand: #0E7C66;--bg:#fff}'), '#0e7c66');
  assert.equal(br.brandOf('#0b6e4f', ours), '#0b6e4f'); assert.equal(br.brandOf('#4c3fe0', ours), '#4c3fe0', 'chosen in Settings');
});

test('the logo is shown as an image, never inlined as markup', () => {
  fs.writeFileSync(path.join(DATA, 'branding.json'), JSON.stringify({ name: 'Harbor Lane', logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }));
  br.init({ DATA, isAdmin: () => true });
  assert.match(br.logoHtml(), /^<img class="brand-logo" src="data:image\/svg\+xml;base64,PHN2Zz48L3N2Zz4=" alt="Harbor Lane">$/);
});
