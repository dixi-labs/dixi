// RLS demo for the fictional company «Harbor Lane Market»: generated numbers, no data connection needed.
// Writes three datasets in the shape the default builder reads ({ meta, columns, rows }):
//   sales   — month x store, filtered by `region` (row-level security)
//   stores  — store list with manager, filtered by `region`
//   targets — company-wide monthly targets, declared `public` in spec.json (everyone sees all rows)
// Totals are NOT pre-computed here: the builder sums the rows each viewer receives.
import fs from 'node:fs';
import path from 'node:path';

const out = process.env.OUT_DIR;
const STORES = [
  ['HL-N01', 'Harbor Lane Riverside', 'North', 'Avery Quinn'], ['HL-N02', 'Harbor Lane Old Town', 'North', 'Blake Moreno'],
  ['HL-N03', 'Harbor Lane Hillcrest', 'North', 'Casey Lund'], ['HL-N04', 'Harbor Lane Northgate', 'North', 'Drew Patel'],
  ['HL-C01', 'Harbor Lane Midtown', 'Central', 'Emery Shaw'], ['HL-C02', 'Harbor Lane Market Sq.', 'Central', 'Finley Ortiz'],
  ['HL-C03', 'Harbor Lane Lakeside', 'Central', 'Gray Ito'], ['HL-C04', 'Harbor Lane Parkview', 'Central', 'Harper Dunn'],
  ['HL-S01', 'Harbor Lane Bayfront', 'South', 'Indy Romero'], ['HL-S02', 'Harbor Lane Southpoint', 'South', 'Jules Kerr'],
  ['HL-S03', 'Harbor Lane Seaview', 'South', 'Kai Novak'], ['HL-S04', 'Harbor Lane Harbor Rd', 'South', 'Lee Ambrose'],
];
const MONTHS = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
// Deterministic pseudo-random numbers so every build shows the same figures.
let seed = 20261213;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

const sales = [];
for (const m of MONTHS) {
  for (const [code, name, region] of STORES) {
    const base = region === 'North' ? 52000 : region === 'Central' ? 61000 : 47000;
    const revenue = Math.round(base * (0.85 + rnd() * 0.3));
    const orders = Math.round(revenue / (38 + rnd() * 6));
    sales.push({ month: m, region, store_code: code, store: name, orders, revenue });
  }
}
const stores = STORES.map(([store_code, store, region, manager]) => ({ region, store_code, store, manager }));
const targets = MONTHS.map((month, i) => ({ month, company_target: 640000 + i * 10000 }));

const write = (name, rows) => fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({
  meta: { label: name, type: 'generated' },
  columns: Object.keys(rows[0]).map((k) => ({ name: k, type: typeof rows[0][k] === 'number' ? 'number' : 'string' })),
  rows,
}));
write('sales', sales);
write('stores', stores);
write('targets', targets);
console.log(`[rls-demo] sales ${sales.length} rows, stores ${stores.length}, targets ${targets.length}`);
