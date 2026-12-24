// ESLint for Dixi: `npm run lint`. It looks for mistakes (a name that does not exist, a key written twice, a value nobody uses),
// not for style: there are no formatting rules here, on purpose. The TypeScript files are not read here: the compiler reports the
// same mistakes in them (tsconfig.json).
import fs from 'node:fs';
import path from 'node:path';
import js from '@eslint/js';
import globals from 'globals';
import * as espree from 'espree';

const here = import.meta.dirname;
const UNUSED = { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true };

/** Names declared at the top of a browser file. */
function topNames(file) {
  const names = [];
  for (const n of espree.parse(fs.readFileSync(path.join(here, file), 'utf8'), { ecmaVersion: 2024, sourceType: 'script' }).body) {
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') names.push(n.id.name);
    if (n.type === 'VariableDeclaration') for (const d of n.declarations) if (d.id.type === 'Identifier') names.push(d.id.name);
  }
  return names;
}

/** Files the server joins into ONE program share their top names without import/export: each file is told the names of the
 *  others. A name that is in none of them is still reported. */
function joined(files) {
  const names = new Map(files.map((f) => [f, topNames(f)]));
  return files.map((f) => ({
    files: [f],
    languageOptions: { globals: Object.fromEntries(files.filter((x) => x !== f).flatMap((x) => names.get(x)).map((n) => [n, 'writable'])) },
    rules: { 'no-unused-vars': ['error', { ...UNUSED, vars: 'local' }] },
  }));
}

const cockpitUi = fs.readdirSync(path.join(here, 'cockpit-ui')).filter((f) => f.endsWith('.js')).map((f) => 'cockpit-ui/' + f);
// Put into the page by the server: tz.js, runtimes.js, datasets-formfill.client.js.
const FROM_SERVER = { dixiOff: 'readonly', dixiDur: 'readonly', DixiForm: 'readonly', DixiPrep: 'readonly' };

export default [
  { ignores: ['node_modules/', 'brand/'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['error', UNUSED],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Matters of taste, or wanted here (file names and texts are cleaned of control characters).
      'no-control-regex': 'off',
      'no-useless-assignment': 'off',
      'no-useless-escape': 'off',
      'preserve-caught-error': 'off',
    },
  },
  { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs', ecmaVersion: 2024, globals: globals.node } },
  { files: ['**/*.mjs'], languageOptions: { sourceType: 'module', ecmaVersion: 2024, globals: globals.node } },
  // Run on both sides.
  { files: ['query/*.js'], languageOptions: { globals: { ...globals.browser, ...FROM_SERVER } } },
  {
    files: ['**/*.client.js', 'cockpit-ui/*.js', 'builder/*.js', 'viz/*.js', 'page-kit/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...Object.fromEntries(Object.keys(globals.node).map((n) => [n, 'off'])), ...globals.browser, ...FROM_SERVER, module: 'readonly', require: 'readonly' } },
  },
  ...joined(cockpitUi),
  ...joined(['datasets-formfill.client.js', 'datasets-prep.client.js', 'datasets-entry.client.js']),
];
