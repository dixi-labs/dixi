// Builds Dixi: the TypeScript of the server becomes plain JavaScript in ../build, next to everything else the app needs (pages,
// pictures, the browser code of the screens, tests). Node runs ../build; it never sees a type. `npm run build`, or node build.mjs [folder].
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const here = import.meta.dirname, out = path.resolve(process.argv[2] || path.join(here, '..', 'build'));
if (out === here || here.startsWith(out + path.sep)) throw new Error('Build into another folder than the source.');
// Only what an earlier build left may be cleared: any other folder with files in it is somebody's.
const MARK = '.dixi-build';
if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, MARK))) throw new Error(`${out} is not empty and was not made by this build.`);
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f !== 'node_modules') fs.rmSync(path.join(out, f), { recursive: true, force: true });
fs.writeFileSync(path.join(out, MARK), '');

// An error in the types stops the build: nothing half checked is ever run.
const tsc = path.join(path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');
const r = spawnSync(process.execPath, [tsc, '-p', here, '--noEmit', 'false', '--noEmitOnError', '--outDir', out], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status || 1);
fs.rmSync(path.join(out, 'types'), { recursive: true, force: true });        // only types: nothing in it runs

// query/ and viz/ also run in the browser and inside a report, where there is no require(): each of these files gets a coat that
// works in both places. In Node it is a module as the compiler wrote it; in a page it takes what it needs from window and puts
// itself there under its own name. A page loads them in order, so a file finds what it needs; what is missing stays undefined.
const BROWSER = {
  query: { engine: 'DixiQuery', look: 'DixiLook', metric: 'DixiMetric', grain: 'DixiGrain', timecalc: 'DixiTime', ask: 'DixiAsk', dbt: 'DixiDbt', sqltext: 'DixiSqlText' },
  viz: { marks: 'DixiMarks', viz: 'DixiViz', view: 'DixiView', select: 'DixiSelect', png: 'DixiPng', board: 'DixiBoard' },
};
const NAMES = Object.assign({}, ...Object.values(BROWSER));
for (const [dir, files] of Object.entries(BROWSER)) for (const [name, global] of Object.entries(files)) {
  const file = path.join(out, dir, name + '.js'), code = fs.readFileSync(file, 'utf8'), needs = {};
  for (const m of code.matchAll(/\brequire\((["'])([^"']+)\1\)/g)) {
    const from = NAMES[path.basename(m[2], '.js')];
    if (!from || !m[2].startsWith('.')) throw new Error(`${dir}/${name}.ts requires ${m[2]}, which the browser does not have.`);
    needs[m[2]] = from;
  }
  fs.writeFileSync(file, `(function (root, make) {
  if (typeof module === 'object' && module.exports) make(module, require);
  else { var names = ${JSON.stringify(needs)}, m = { exports: {} }; make(m, function (f) { return root[names[f]]; }); root.${global} = m.exports; }
})(typeof self !== 'undefined' ? self : this, function (module, require) {
${code.trimEnd()}
});
`);
}

// Everything that is not TypeScript goes as it is; it is copied last, so it replaces what the compiler wrote of it.
const DEV = new Set(['node_modules', 'types', 'build.mjs', 'eslint.config.mjs', 'tsconfig.json', 'tsconfig.shared.json', 'tsconfig.dixi.json', 'tsconfig.browser.json']);
fs.cpSync(here, out, { recursive: true, filter: (f) => !/\.m?ts$/.test(f) && !DEV.has(path.relative(here, f)) });

// The libraries stay in app/node_modules. In the Docker image they are installed next to the build instead (DIXI_NO_LINK).
const libs = path.join(here, 'node_modules'), link = path.join(out, 'node_modules');
if (!process.env.DIXI_NO_LINK && fs.existsSync(libs) && !fs.lstatSync(link, { throwIfNoEntry: false })) fs.symlinkSync(libs, link, 'junction');
