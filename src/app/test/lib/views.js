// A view of every drawing of Explore (viz/viz.ts), for the tests of Format and Theme.
'use strict';
const d = (id, o) => Object.assign({ id, f: id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, f: id, kind: 'm', label: id, fmt: 'money', adds: true }, o);
const view = (mark, sh, groups, o) => Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', analytics: [], width: 600, height: 300, today: '2026-12-15' }, o);
const R = ['North', 'South', 'East', 'West', 'Harbor'], VALS = [1284300, 965200, 742800, 512400, 238700], MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${('0' + (i + 1)).slice(-2)}-01`);
const Sales = m('Sales'), Cost = m('Cost'), Rate = m('Rate', { fmt: 'pct', adds: false }), Orders = m('Orders', { fmt: 'number' }), Goal = m('Goal'), Month = d('Month', { level: 'month' });
const wave = (i, s) => Math.round((820000 + 130000 * Math.sin(i / 2 + s * 1.7) + 21000 * i) * (1 - s * 0.17));
const byR = () => R.map((r, i) => ({ v: { Region: r }, m: { Sales: VALS[i], Cost: Math.round(VALS[i] * (0.62 + i * 0.05)), Rate: 0.31 - i * 0.037, Orders: 1200 - i * 170, Returns: [60, 30, 71, 18, 9][i], Goal: 800000 } }));
const byM = () => MONTHS.map((x, i) => ({ v: { Month: x }, m: { Sales: wave(i, 0), Cost: Math.round(wave(i, 1) * 0.4), Rate: 0.2 + 0.013 * i } }));
const byMR = () => MONTHS.flatMap((x, i) => R.slice(0, 3).map((r, s) => ({ v: { Month: x, Region: r }, m: { Sales: wave(i, s) } })));
const visits = () => MONTHS.slice(4, 11).flatMap((first, i) => MONTHS.slice(4 + i, 11).map((at, k) => ({ v: {}, m: {}, co: { first, at, v: Math.round((1300 + 90 * i) * (k ? 0.5 / Math.sqrt(k) : 1)), lo: '2026-05-01', hi: '2026-11-28' } })));
/** A view of every drawing. own: the colors the model gives to regions. */
function views(own) {
  const reg = d('Region', own && { colors: own }), co = { level: 'month', name: 'purchase' }, who = { rows: [Month], detail: [d('Customer')] };
  return {
    column: view('bar', { cols: [reg], rows: [Sales] }, byR()), hbar: view('bar', { rows: [reg], cols: [Sales] }, byR()), stacked: view('bar', { cols: [Month], rows: [Sales], color: [reg] }, byMR()),
    hstack: view('bar', { rows: [Month], cols: [Sales], color: [reg] }, byMR()), line: view('line', { cols: [Month], rows: [Sales] }, byM()), lines: view('auto', { cols: [Month], rows: [Sales], color: [reg] }, byMR()),
    area: view('area', { cols: [Month], rows: [Sales] }, byM()), areas2: view('area', { cols: [Month], rows: [Sales], color: [reg] }, byMR()), circle: view('circle', { cols: [reg], rows: [Sales] }, byR()),
    hcircle: view('circle', { rows: [reg], cols: [Sales] }, byR()), two: view('bar', { cols: [reg], rows: [Sales, Cost] }, byR()), percent: view('line', { cols: [Month], rows: [Rate] }, byM()),
    scaled: view('bar', { cols: [reg], rows: [Sales], color: [Cost] }, byR()), dual: view('dual', { cols: [Month], rows: [Sales, Rate] }, byM()), scatter: view('auto', { cols: [Orders], rows: [Sales], detail: [reg] }, byR()),
    points: view('auto', { cols: [Orders], rows: [Sales], color: [reg] }, byR()), pie: view('pie', { color: [reg], size: [Sales] }, byR()), treemap: view('treemap', { detail: [reg], size: [Sales] }, byR()),
    sunburst: view('sunburst', { color: [reg], detail: [Month], size: [Sales] }, byMR()), funnel: view('funnel', { rows: [m('Returns', { fmt: 'number' })], cols: [Orders], detail: [reg] }, byR()),
    waterfall: view('waterfall', { cols: [reg], rows: [Sales] }, byR()), steps: view('steps', { rows: [reg], cols: [Sales] }, byR()), bullet: view('bullet', { rows: [reg], cols: [Sales, Goal] }, byR()),
    gauge: view('gauge', { rows: [reg], cols: [Sales, Goal] }, byR()), table: view('text', { rows: [reg], label: [Sales, Cost] }, byR()), heat: view('square', { rows: [reg], cols: [Month], color: [Sales] }, byMR()),
    kpi: view('auto', { label: [Sales] }, [{ v: {}, m: { Sales: 3743400 } }]),
    kpiline: view('auto', { label: [Sales] }, [{ v: {}, m: { Sales: 3743400, 'Sales~was': 3500000 } }], { kpi: { cmp: 'ly', line: true, level: 'month', down: {} }, grand: { m: {}, byCol: Object.fromEntries(byM().map((g) => [JSON.stringify([g.v.Month]), g.m])) } }),
    cohort: view('cohort', who, visits(), { cohort: co }), curves: view('cohort', who, visits(), { cohort: Object.assign({ curve: true, num: true }, co) }), box: view('box', { cols: [reg], rows: [Sales], detail: [Month] }, byMR()),
    map: view('map', { cols: [d('Lon')], rows: [d('Lat')], size: [Sales], color: [Cost] }, byR().map((g, i) => ({ v: { Lon: 5 + i, Lat: 50 + (i * 7) % 4 }, m: g.m }))),
    areas: view('areas', { detail: [reg], color: [Sales] }, byR(), { shapes: { name: 'Areas', areas: R.map((n, i) => ({ n, p: [[[i * 11, 0, i * 11 + 10, 0, i * 11 + 10, 10, i * 11, 10]]] })) } }),
    gantt: view('gantt', { rows: [d('Task')], cols: [d('Start', { level: 'day' }), d('End', { level: 'day' })] }, ['Plan', 'Build'].map((t, i) => ({ v: { Task: t, Start: `2026-1${i}-01`, End: `2026-1${i}-28` }, m: {} }))),
  };
}

module.exports = { views, d, m, view, byR, byM, byMR, R, VALS, MONTHS, Sales, Cost, Rate, Orders, Goal, Month };
