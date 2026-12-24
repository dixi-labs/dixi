// Name the failed tests on the run page (GitHub annotations), so nobody has to open the full log.
// Input: the TAP file written by `node --test --test-reporter=tap`.
import fs from 'node:fs';

const lines = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
const enc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
let shown = 0;
for (let i = 0; i < lines.length && shown < 10; i++) {
  const m = lines[i].match(/^(\s*)not ok \d+ - (.*)$/);
  if (!m) continue;
  const end = lines.findIndex((l, j) => j > i && l.trim() === '...');
  const body = lines.slice(i + 1, end < 0 ? i + 40 : end);
  const at = (body.find((l) => /^\s*location:/.test(l)) || '').match(/src\/build\/(test\/[^:']+):(\d+)/);
  const why = body.filter((l) => !/^\s*(---|duration_ms|type|location|failureType):?/.test(l)).slice(0, 25).join('\n');
  console.log(`::error ${at ? `file=src/app/${at[1]},line=${at[2]},` : ''}title=${enc(m[2]).replace(/[:,]/g, ' ')}::${enc(why)}`);
  shown++;
}
