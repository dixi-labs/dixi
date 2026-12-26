/* chart-library/library.ts — the charts of Dixi, one entry each: when to use it, when not, how people read it, the data it needs, and the
 * block that draws it. The one place these things are written: the Chart library page shows them, the Dashboard Builder takes
 * its texts from here, and AI assistants look them up (MCP search_charts) before they declare a page.
 *
 *   ENTRIES           [{ id, name, group, use, avoid, read, data, tips, also, explore, block }]
 *   catalog(query)    the list without the samples · card(id)  everything about one chart, for an AI
 *   sample(id)        { v, X }: the numbers of the entry's block over the sample rows, ready for DixiChart.draw or DixiDraw
 *
 * An entry is a use, not a drawing: «Several lines» and «Line against last year» are both chart "line". The block is what an author
 * writes in spec.json «page» (reportpage.ts), and the sample is drawn from it by the code that draws reports.
 * The sample rows are fictional («Harbor Lane Market»). Browser: window.DixiLibrary. Node: require('./chart-library/library.js'). */
import type { Dict } from '../types/core.js';
import M = require('../query/metric.js');
import R = require('../page-kit/rows.js');
import SH = require('../page-kit/shapes.js');

interface Entry { id: string; name: string; group: string; use: string; avoid: string; read: string; data: string; tips: string[]; also: string; explore?: string; block: Dict }

/* ── the sample: a small chain of shops ────────────────────────────────── */
var REGIONS = ['North', 'South', 'East', 'West', 'Central'], GOODS = ['Fresh', 'Grocery', 'Drinks', 'Household', 'Bakery'], CHANNELS = ['In store', 'Online', 'Delivery app'];
var METRICS: Dict[] = [
  { id: 'revenue', name: 'Revenue', formula: 'SUM([revenue])', format: 'money', good: 'up' },
  { id: 'target', name: 'Target', formula: 'SUM([target])', format: 'money' },
  { id: 'orders', name: 'Orders', formula: 'SUM([orders])', good: 'up' },
  { id: 'margin_rate', name: 'Margin rate', formula: 'SUM([margin]) / SUM([revenue])', format: 'pct', good: 'up' },
  { id: 'basket', name: 'Average basket', formula: 'SUM([revenue]) / SUM([orders])', format: 'money', good: 'up' },
  { id: 'visitors', name: 'Visitors', formula: 'SUM([visitors])', good: 'up' },
  { id: 'order_value', name: 'Order value', formula: 'SUM([order_value])', format: 'money' },
  { id: 'score', name: 'Score', formula: 'AVG([score])', good: 'up' },
  { id: 'complaints', name: 'Complaints', formula: 'SUM([complaints])', good: 'down' },
  { id: 'women', name: 'Women', formula: 'SUM([women])' },
  { id: 'men', name: 'Men', formula: 'SUM([men])' },
  { id: 'done', name: 'Done', formula: 'SUM([steps_done]) / SUM([steps])', format: 'pct', good: 'up' },
];
var LABELS: Dict = { month: 'Month', region: 'Region', category: 'Category', store: 'Store', channel: 'Channel', day: 'Day', order_id: 'Order', step: 'Step', team: 'Team', topic: 'Topic', department: 'Department', reason: 'Reason', age: 'Age', weekday: 'Weekday', hour: 'Hour', task: 'Task', delivery: 'Delivery' };
/** The column that says when, per query. */
var TIME: Dict<string> = { sales: 'month', days: 'day', plan: 'start_date' };

/** Numbers between 0 and 1 that look like chance and are the same every time. */
function dice(seed: number) { return function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }
var two = function (n: number) { return (n < 10 ? '0' : '') + n; };
var ROWS: Dict<() => Dict[]> = {
  sales: function () {
    var d = dice(7), out: Dict[] = [], size: Dict = { North: 1.3, South: 1.12, East: 0.95, West: 0.78, Central: 0.6 }, grow: Dict = { North: 1.05, South: 0.93, East: 1.16, West: 1.09, Central: 1.02 }, part = [0.34, 0.27, 0.16, 0.14, 0.09], rate = [0.31, 0.22, 0.27, 0.35, 0.42], season = [0.86, 0.84, 0.94, 0.97, 1.02, 1.04, 0.98, 0.95, 1.01, 1.06, 1.12, 1.3];
    for (var m = 0; m < 24; m++) REGIONS.forEach(function (r, i) { GOODS.forEach(function (g, k) {
      var year = m < 12 ? 1 : grow[r], drift = 1 + (k === 2 ? 0.045 : k === 1 ? -0.018 : k === 4 ? 0.02 : 0) * m, wave = 1 + 0.09 * Math.sin(m / 2.3 + i * 1.7), base = 420000 * size[r] * part[k] * year * drift * wave * (0.96 + 0.08 * d()), v = Math.round(base * season[m % 12]);
      out.push({ month: (2025 + Math.floor(m / 12)) + '-' + two(m % 12 + 1) + '-01', region: r, category: g, revenue: v, target: Math.round(420000 * size[r] * part[k] * season[m % 12] * (m < 12 ? 1 : 1.06)), margin: Math.round(v * (rate[k] + 0.012 * d() - (i === 3 ? 0.03 : 0) + (m < 12 ? 0 : [0.031, -0.012, 0.018, -0.027, 0.009][k]))), orders: Math.round(v / (21 + 5 * i + 3 * d())) });
    }); });
    return out;
  },
  stores: function () {
    var d = dice(21), names = ['Pier Road', 'Mill Lane', 'Station Square', 'Oak Street', 'Hill Top', 'Old Port', 'Garden Row', 'Canal Side', 'Market Hall', 'Lake View', 'North Gate', 'Elm Park', 'Bridge End', 'Sun Court', 'River Bend', 'Stone Yard', 'Fern Close', 'High Street', 'West Dock', 'Rose Hill', 'Church Way', 'Field House', 'Beacon', 'Orchard', 'Quarry', 'Willow Walk', 'Kings Cross', 'Sand Bay', 'Copper Mill', 'Birch Lane'];
    return names.map(function (n, i) { var v = Math.round(2.6e6 * Math.pow(0.925, i) * (0.85 + 0.3 * d())), r = REGIONS[i % 5]; return { store: n, region: r, revenue: v, margin: Math.round(v * (0.33 - 0.045 * Math.min(1, v / 3e6) + 0.07 * (d() - 0.5))), orders: Math.round(v / (18 + 16 * d())), lat: +(({ North: 52.9, South: 51.2, East: 52.1, West: 51.9, Central: 52.3 } as Dict)[r] + 0.75 * (d() - 0.5)).toFixed(3), lon: +(({ North: 5.6, South: 5.2, East: 6.7, West: 4.4, Central: 5.5 } as Dict)[r] + 0.8 * (d() - 0.5)).toFixed(3) }; });
  },
  days: function () { var d = dice(5), out: Dict[] = []; for (var i = 0; i < 365; i++) { var t = new Date(Date.UTC(2026, 0, 1 + i)), w = t.getUTCDay(), k = t.toISOString().slice(0, 10); if (k === '2026-01-01' || k === '2026-12-25') continue; out.push({ day: k, revenue: Math.round(62000 * (w === 6 ? 1.6 : w === 0 ? 1.25 : w === 5 ? 1.2 : 0.9) * (k > '2026-12-10' ? 1.45 : k > '2026-07-05' && k < '2026-08-16' ? 0.8 : 1) * (0.85 + 0.3 * d())) }); } return out; },
  orders: function () { var d = dice(9), out: Dict[] = [], days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; for (var i = 0; i < 600; i++) { var x = d() + d() + d() - 1.5, r = i % 5; out.push({ order_id: 'O-' + (1000 + i), region: REGIONS[r], weekday: days[i % 7], order_value: +(Math.exp(3.35 + 0.12 * (r - 2) + 0.62 * x * (r === 1 ? 1.35 : 1)) * (i % 97 === 0 ? 2.4 : 1)).toFixed(2) }); } return out; },
  steps: function () { return [['Visits', 48200], ['Product viewed', 21900], ['Added to cart', 6400], ['Checkout', 3100], ['Order placed', 2240]].map(function (x) { return { step: x[0], visitors: x[1] }; }); },
  flows: function () { var d = dice(3), out: Dict[] = []; CHANNELS.forEach(function (c, i) { GOODS.forEach(function (g, k) { ['Taken home', 'Same day', 'Next day'].forEach(function (y, j) { if (i === 0 && j === 2) return; var v = [9, 4.2, 2.6][i] * [0.34, 0.27, 0.16, 0.14, 0.09][k] * [[0.92, 0.08, 0], [0.18, 0.3, 0.52], [0, 0.86, 0.14]][i][j] * (0.7 + 0.6 * d()); if (v > 0) out.push({ channel: c, category: g, delivery: y, revenue: Math.round(v * 1e6) }); }); }); }); return out; },
  hours: function () { var d = dice(11), out: Dict[] = []; ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (w, i) { for (var h = 8; h < 21; h++) out.push({ weekday: w, hour: two(h) + ':00', orders: Math.round((60 + 130 * Math.exp(-Math.pow(h - 18, 2) / 5) * (i < 5 ? 1 : 0.4) + 110 * Math.exp(-Math.pow(h - 11.5, 2) / 6) * (i > 4 ? 1.7 : 0.7)) * (0.9 + 0.2 * d())) }); }); return out; },
  departments: function () { return [['Fruit and vegetables', 5.42], ['Milk, cheese and eggs', 4.61], ['Meat and fish', 4.35], ['Bread and pastry', 2.98], ['Snacks and sweets', 2.74], ['Water and soft drinks', 2.31], ['Frozen food', 1.87], ['Cleaning and laundry', 1.52], ['Coffee and tea', 1.21], ['Baby and child', 0.84]].map(function (x) { return { department: x[0], revenue: Math.round(+x[1] * 1e6) }; }); },
  complaints: function () { return [['Late', 412], ['Damaged', 268], ['Missing', 143], ['Price', 61], ['Mix-up', 47], ['Staff', 29], ['Website', 21], ['Packing', 12]].map(function (x) { return { reason: x[0], complaints: x[1] }; }); },
  scores: function () { var a: Dict = { Price: [7.1, 7.9], 'Fresh food': [8.6, 7.4], Choice: [7.8, 8.3], Staff: [8.9, 7.2], Checkout: [6.4, 8.1], Parking: [5.9, 7.7], Opening: [8.2, 8.0] }, out: Dict[] = []; Object.keys(a).forEach(function (t) { ['City stores', 'Out of town'].forEach(function (s, i) { out.push({ topic: t, team: s, score: a[t][i] }); }); }); return out; },
  people: function () { return [['18–24', 4100, 3700], ['25–34', 8200, 6900], ['35–44', 9600, 7800], ['45–54', 7400, 6800], ['55–64', 5600, 5900], ['65+', 3900, 3100]].map(function (x) { return { age: x[0], women: x[1], men: x[2] }; }); },
  plan: function () { return [['Choose the site', '2026-07-06', '2026-08-07', 5, 5], ['Lease and permits', '2026-07-27', '2026-09-11', 6, 6], ['Building work', '2026-09-07', '2026-11-13', 9, 12], ['Shelves and tills', '2026-10-19', '2026-11-27', 2, 5], ['Hire the team', '2026-09-21', '2026-11-20', 7, 10], ['Training', '2026-11-16', '2026-12-11', 0, 4], ['First stock', '2026-11-30', '2026-12-12', 0, 3], ['Opening week', '2026-12-14', '2026-12-20', 0, 2]].map(function (x) { return { task: x[0], start_date: x[1], end_date: x[2], steps_done: x[3], steps: x[4] }; }); },
};
var made: Dict<Dict[]> = {}, rowsOf = function (q: string) { return made[q] || (made[q] = ROWS[q]()); };

/* ── the entries ───────────────────────────────────────────────────────── */
var GROUPS = ['Single value', 'Compare', 'Over time', 'Part of whole', 'Change and flow', 'Relationship', 'Distribution', 'Places and plans', 'Detail'];
var ENTRIES: Entry[] = [
  { id: 'kpi', name: 'Big number', group: 'Single value', also: 'kpi card, scorecard, headline, metric tile', explore: 'Big number', block: { chart: 'kpi', metric: 'revenue', query: 'sales', compare: 'previous_year' },
    use: 'One headline number with its change against another period.', avoid: 'For several items next to each other, use bars.', read: 'The number, then the arrow: against which period, and is that good or bad.',
    data: 'A date column and the number. Two years of rows when it is compared with last year.', tips: ['Three to six at the top of a page, the most important one first.', 'A number without a comparison says little: always give one.'] },
  { id: 'gauge', name: 'Progress to target', group: 'Single value', also: 'gauge, meter, speedometer, attainment', explore: 'Gauge', block: { chart: 'gauge', metric: 'revenue', query: 'sales', compare: 'metric:target', period: 'latest' },
    use: 'One number against its target.', avoid: 'Without a target, use a big number. For many items with targets, use target bars.', read: 'The bar fills towards the mark, which is the target. Past the mark, the target is met.',
    data: 'The number and its target in the same rows.', tips: ['A straight bar is read faster than a dial and takes a third of the room.'] },

  { id: 'bar', name: 'Columns', group: 'Compare', also: 'bar chart, column chart, vertical bars', explore: 'Columns', block: { chart: 'bar', metric: 'revenue', query: 'sales', by: 'region', period: 'latest' },
    use: 'Compare up to about 8 groups with short names, or a few periods.', avoid: 'For long names or many groups, use bars. For more than 12 periods, use a line.', read: 'Compare the heights. The axis starts at zero, so twice as high is twice as much.',
    data: 'One text column and one number.', tips: ['Largest first, unless the groups have an order of their own (sizes, weekdays).'] },
  { id: 'hbar', name: 'Bars', group: 'Compare', also: 'horizontal bar chart, bar chart', explore: 'Bars', block: { chart: 'hbar', metric: 'revenue', query: 'departments', by: 'department' },
    use: 'Compare many groups, or groups with long names.', avoid: 'For values over time, use a line or columns.', read: 'From the top down: the longest bar is the largest value.',
    data: 'One text column and one number.', tips: ['The safest choice when you are not sure.', 'Groups beyond the first 12 become “Other”; set "top" to show more or fewer.'] },
  { id: 'hbar-facet', name: 'One chart per group', group: 'Compare', also: 'facet, facet wrap, trellis, small multiples, panels, grid of charts', block: { chart: 'hbar', metric: 'revenue', query: 'sales', by: 'category', facet: 'region', period: 'latest', layers: ['average'] },
    use: 'The same comparison side by side for each region, channel or team.', avoid: 'For one total per group, use bars.', read: 'All panels have the same scale and the same order, so a bar twice as long is twice as much in any of them.',
    data: 'A second text column for the panels, up to 12 items.', tips: ['Works for almost every chart: add "facet" to the block of a line, a histogram, a donut and others.'] },
  { id: 'grouped-columns', name: 'Grouped columns', group: 'Compare', also: 'clustered columns, side by side bars', explore: 'Columns', block: { chart: 'bar', metric: 'revenue', query: 'flows', by: 'category', split: 'channel' },
    use: 'Compare 2 or 3 series inside each group.', avoid: 'With more than 3 series the columns get thin: use a heatmap or small multiples.', read: 'First inside a group, then the same color from group to group.',
    data: 'Two text columns and one number.', tips: ['Put the comparison that matters most side by side: that column goes in "split".'] },
  { id: 'bullet', name: 'Target bars', group: 'Compare', also: 'bullet chart, actual vs target, quota, budget', explore: 'Bullet chart', block: { chart: 'bullet', metric: 'revenue', query: 'sales', by: 'region', compare: 'metric:target', period: 'latest' },
    use: 'Each item against its own target.', avoid: 'Without targets, use bars.', read: 'The mark is 100 % of the target. Green bars reach it, red ones do not.',
    data: 'One text column, the number and its target.', tips: ['Items of different size become comparable: every bar is a percentage of its own target.'] },
  { id: 'variance', name: 'Difference bars', group: 'Compare', also: 'variance chart, diverging bars, gain and loss, budget variance', block: { chart: 'variance', metric: 'revenue', query: 'sales', by: 'region', compare: 'previous_year' },
    use: 'Show only what changed: who gained and who lost against last year or the budget.', avoid: 'When the size of the items matters too, use before and after, or a table.', read: 'Right of the line is more, left is less. The longest bars moved the most.',
    data: 'One text column, the number, and what it is compared with: a date column, or a target.', tips: ['Sorted from the largest gain to the largest loss.'] },
  { id: 'dumbbell', name: 'Before and after', group: 'Compare', also: 'dumbbell, dot plot, range plot, gap chart, connected dots', block: { chart: 'dumbbell', metric: 'margin_rate', query: 'sales', by: 'category', compare: 'previous_year' },
    use: 'Two values per item and the gap between them.', avoid: 'For more than about 15 items, use a table with trends.', read: 'The colored dot is now, the grey one before. A long line is a big change.',
    data: 'One text column, the number, and a date column or a second number to compare with.', tips: ['Works well for rates: the axis need not start at zero, because positions are compared, not lengths.'] },
  { id: 'butterfly', name: 'Two sides', group: 'Compare', also: 'butterfly, population pyramid, tornado, back to back bars', block: { chart: 'butterfly', metrics: ['women', 'men'], query: 'people', by: 'age', sort: 'data' },
    use: 'Two groups over the same steps, such as women and men by age.', avoid: 'For exact differences between the sides, use grouped columns.', read: 'Compare the shape on the left with the shape on the right.',
    data: 'One text column with an order (age, salary band) and two numbers in the same unit.', tips: ['Set "sort": "data" and order the rows in SQL, so that the steps stand in their own order.'] },
  { id: 'radar', name: 'Radar', group: 'Compare', also: 'spider chart, web chart, profile', block: { chart: 'radar', metric: 'score', query: 'scores', by: 'topic', split: 'team' },
    use: 'The profile of 1 to 3 items over 4 to 10 criteria that share one scale, such as survey scores.', avoid: 'For criteria in different units, or to read exact values, use a table or bars.', read: 'Where the shapes part is where the items differ. Compare along one spoke at a time; the area means nothing.',
    data: 'One row per criterion and item, with a number on one common scale.', tips: ['More than 3 shapes cannot be told apart.', 'Keep similar criteria next to each other.'] },

  { id: 'line', name: 'Line', group: 'Over time', also: 'line chart, trend, time series', explore: 'Line', block: { chart: 'line', metric: 'orders', query: 'sales', by: 'month' },
    use: 'A trend over 6 or more periods.', avoid: 'For fewer than 4 periods, use columns.', read: 'Follow the direction first, then the peaks. The line under the title says when the axis does not start at zero.',
    data: 'A date column and one number.', tips: ['A missing period is a gap in the line, never a straight line across it.'] },
  { id: 'line-layers', name: 'Line with analysis', group: 'Over time', also: 'annotations, average line, trend line, moving average, target band, event, reference line', explore: 'Line', block: { chart: 'line', metric: 'orders', query: 'sales', by: 'month', layers: ['trend', 'moving_average:3', { at: '2026-05-01', until: '2026-07-31', label: 'Road works' }] },
    use: 'A trend with what explains it: average, trend, target range, events.', avoid: 'Two or three layers at most: more hide the line.', read: 'The dotted line is the trend, the second line the average of the last 3 months. The grey part is an event.',
    data: 'As a line. Levels and events are written into the block, averages and trends are calculated.', tips: ['Layers: average, median, trend, moving average, a level, a range, a date with a note.', 'Drag over some months to zoom in.'] },
  { id: 'line-last-year', name: 'Line against last year', group: 'Over time', also: 'year over year, yoy, comparison line', explore: 'Line', block: { chart: 'line', metric: 'revenue', query: 'sales', by: 'month', compare: 'previous_year' },
    use: 'Is this better than the same time last year? Seasons cancel out.', avoid: 'For less than two years of data, use a plain line.', read: 'The dashed line is the year before. The gap between the lines is the growth.',
    data: 'A date column and one number, over two years.', tips: ['The best main chart for most monthly reports.'] },
  { id: 'lines', name: 'Several lines', group: 'Over time', also: 'multi-line, line by group', explore: 'Line', block: { chart: 'line', metric: 'revenue', query: 'sales', by: 'month', split: 'region' },
    use: 'Compare the trends of 2 to 5 items.', avoid: 'For more items, use small multiples.', read: 'Which lines cross, which drift apart.',
    data: 'A date column, one text column and one number.', tips: ['The five largest items have a color, the others are together in “Other”.'] },
  { id: 'area', name: 'Area', group: 'Over time', also: 'area chart, filled line', explore: 'Area', block: { chart: 'area', metric: 'orders', query: 'sales', by: 'month' },
    use: 'One trend whose volume matters as much as its direction.', avoid: 'For several series, use lines or stacked columns: areas cover each other.', read: 'The filled part is the amount; the axis starts at zero.',
    data: 'A date column and one number that adds up.', tips: [] },
  { id: 'stacked', name: 'Stacked columns', group: 'Over time', also: 'stacked bar chart, composition over time', explore: 'Stacked bars', block: { chart: 'stacked', metric: 'revenue', query: 'sales', by: 'month', split: 'category', grain: 'quarter' },
    use: 'A total over time and what it is made of.', avoid: 'To compare the inner parts exactly, use several lines.', read: 'The full height is the total. Only the lowest part stands on a common line, so compare that one first.',
    data: 'A date or text column, one text column with 2 to 5 parts, and a number that adds up.', tips: [] },
  { id: 'share', name: 'Shares over time', group: 'Over time', also: '100% stacked columns, mix, percentage stacked', block: { chart: 'share', metric: 'revenue', query: 'sales', by: 'month', split: 'category', grain: 'quarter' },
    use: 'How the mix changes, whatever the total does.', avoid: 'When the total matters too, use stacked columns.', read: 'Every column is 100 %. A part that gets thicker is gaining share.',
    data: 'A date or text column, one text column with 2 to 5 parts, and a number that adds up.', tips: ['Say next to it whether the total grew: a share can rise while the amount falls.'] },
  { id: 'combo', name: 'Columns and line', group: 'Over time', also: 'combo chart, dual axis, revenue and margin', explore: 'Dual axis', block: { chart: 'combo', metrics: ['revenue', 'margin_rate'], query: 'sales', by: 'month' },
    use: 'An amount and a rate over the same dates, such as revenue and margin rate.', avoid: 'For two amounts in the same unit, use two lines.', read: 'The amount above, the rate below, month under month.',
    data: 'A date column and 2 or 3 numbers.', tips: ['Two units never share one axis: Dixi draws them one above the other, so no false link appears where the lines cross.'] },
  { id: 'cumulative', name: 'Running total', group: 'Over time', also: 'cumulative, year to date, ytd, burn-up, progress of the year', block: { chart: 'cumulative', metric: 'revenue', query: 'sales', by: 'month', compare: 'previous_year' },
    use: 'Will the year reach its target? The amount so far, period after period.', avoid: 'To see single good or bad months, use columns or a line.', read: 'Above the dashed line is ahead of last year (or of the target); the end of the line is the total so far.',
    data: 'A date column and a number that adds up; for a target, rows for the whole year.', tips: ['Rates and averages cannot be added up, so Dixi refuses them here.'] },
  { id: 'multiples', name: 'Small multiples', group: 'Over time', also: 'trellis, facets, panel chart, sparklines', block: { chart: 'multiples', metric: 'revenue', query: 'sales', by: 'month', split: 'region' },
    use: 'The same trend for up to 12 items, without lines that cover each other.', avoid: 'For 2 or 3 items, use several lines.', read: 'All panels have the same scale, so heights can be compared from panel to panel.',
    data: 'A date column, one text column and one number.', tips: [] },
  { id: 'slope', name: 'Slope', group: 'Over time', also: 'slopegraph, before after lines', block: { chart: 'slope', metric: 'revenue', query: 'sales', by: 'region', compare: 'previous_year' },
    use: 'Who rose and who fell between two periods, and who passed whom.', avoid: 'For more than 8 items, use difference bars. For the way in between, use lines.', read: 'Lines that go up have grown. Lines that cross changed places.',
    data: 'One text column, one number and a date column.', tips: [] },
  { id: 'bump', name: 'Ranking over time', group: 'Over time', also: 'bump chart, league table, position over time', block: { chart: 'bump', metric: 'revenue', query: 'sales', by: 'month', split: 'region', grain: 'quarter' },
    use: 'How places in a ranking change.', avoid: 'When the distance between places matters, use lines: a rank hides it.', read: '1 is the first place. A crossing is an overtaking.',
    data: 'A date column, one text column and one number.', tips: ['Six items at most by default; set "top" for more.'] },
  { id: 'calendar', name: 'Calendar', group: 'Over time', also: 'calendar heatmap, daily heatmap, day by day', block: { chart: 'calendar', metric: 'revenue', query: 'days', by: 'day' },
    use: 'Every day of a year: strong weekdays, holidays, days without data.', avoid: 'For a trend, use a line by week or month.', read: 'A column is a week, a row a weekday. The darker, the higher; grey days have no rows.',
    data: 'A date column with one value per day.', tips: ['A quick check that no day is missing in the data.'] },

  { id: 'donut', name: 'Donut', group: 'Part of whole', also: 'pie chart, doughnut, share', explore: 'Pie', block: { chart: 'donut', metric: 'revenue', query: 'sales', by: 'category', period: 'latest' },
    use: 'The shares of 2 to 6 parts at a glance.', avoid: 'For more parts, or parts of nearly the same size, use bars.', read: 'The whole ring is the total in the middle. Read the percentages in the list.',
    data: 'One text column with 2 to 6 parts and a number that adds up.', tips: ['A rate or an average has no parts: Dixi refuses it here.'] },
  { id: 'treemap', name: 'Treemap', group: 'Part of whole', also: 'tree map, nested rectangles', explore: 'Treemap', block: { chart: 'treemap', metric: 'revenue', query: 'flows', by: ['channel', 'category'] },
    use: 'Many parts of a total, also in groups.', avoid: 'To compare parts of similar size, use bars.', read: 'The area is the value. A color is a group, the tiles inside are its parts.',
    data: 'One or two text columns and a number that adds up; no negative values.', tips: ['Put the group first in "by", then what is inside it.'] },
  { id: 'sunburst', name: 'Sunburst', group: 'Part of whole', also: 'nested donut, multi-level pie, ring chart', explore: 'Sunburst', block: { chart: 'sunburst', metric: 'revenue', query: 'flows', by: ['channel', 'category'] },
    use: 'Parts within parts over 2 or 3 levels, when the structure is the message.', avoid: 'To compare sizes, use a treemap or bars.', read: 'From the centre out: each ring splits the part inside it.',
    data: 'Two or three text columns, from the largest group to the smallest, and a number that adds up.', tips: [] },
  { id: 'mekko', name: 'Size and mix', group: 'Part of whole', also: 'marimekko, mosaic, mekko', block: { chart: 'mekko', metric: 'revenue', query: 'flows', by: 'category', split: 'channel' },
    use: 'How large each group is and what it is made of, in one picture.', avoid: 'With more than 8 groups the columns get too thin: use a heatmap.', read: 'The width is the size of the group, the height the share inside it. A large area is a large amount.',
    data: 'Two text columns and a number that adds up.', tips: [] },
  { id: 'pareto', name: 'Pareto', group: 'Part of whole', also: '80/20, abc analysis, cumulative share', block: { chart: 'pareto', metric: 'complaints', query: 'complaints', by: 'reason' },
    use: 'Which few items make most of the total (80/20).', avoid: 'When all items are about equal, use bars.', read: 'Dark bars together make 80% of the total. The dots add up from the first item to the last.',
    data: 'One text column with many items and a number that adds up.', tips: ['Good for reasons of complaints, causes of loss, customers and products.'] },
  { id: 'waterfall', name: 'Build-up', group: 'Part of whole', also: 'waterfall, how parts build a total, profit and loss', explore: 'Waterfall', block: { chart: 'waterfall', metric: 'revenue', query: 'sales', by: 'category', period: 'latest' },
    use: 'How the parts build the total, step by step, also with negative parts.', avoid: 'For shares only, use a donut.', read: 'Each bar starts where the one before ended. The last one is the total.',
    data: 'One text column and a number that adds up; costs are negative.', tips: ['For a profit statement, set "sort": "data" and order the lines in SQL.'] },

  { id: 'bridge', name: 'Bridge', group: 'Change and flow', also: 'waterfall, change bridge, variance walk, what moved it', explore: 'Waterfall', block: { chart: 'waterfall', metric: 'revenue', query: 'sales', by: 'region', compare: 'previous_year' },
    use: 'What moved the total from last year to this year.', avoid: 'Without two periods or a target, use the build-up.', read: 'From the first total to the last one: green adds, red takes away.',
    data: 'One text column, a number that adds up, and a date column.', tips: ['The answer to “why did it change?” in one chart.'] },
  { id: 'funnel', name: 'Conversion funnel', group: 'Change and flow', also: 'funnel, steps, conversion, pipeline', explore: 'Conversion funnel', block: { chart: 'funnel', metric: 'visitors', query: 'steps', by: 'step', sort: 'data' },
    use: 'How many are left at each step of a process.', avoid: 'For groups that are not steps one after the other, use bars.', read: 'The percentage says how many of the step before went on. The lowest one is where most are lost.',
    data: 'One row per step, in order, with a number.', tips: ['Set "sort": "data" and order the steps in SQL.'] },
  { id: 'sankey', name: 'Flow', group: 'Change and flow', also: 'sankey, alluvial, from to, customer journey, migration', block: { chart: 'sankey', metric: 'revenue', query: 'flows', by: ['channel', 'category', 'delivery'] },
    use: 'What goes from where to where, over 2 to 4 steps.', avoid: 'With more than 8 items per step it turns into a tangle: keep the largest, the rest is “Other”.', read: 'The thickness of a band is its amount. Follow one color from left to right; point at a band for its numbers.',
    data: 'One text column per step and a number that adds up.', tips: ['Money by source and use, customers by first and second purchase, stock by origin and destination.'] },
  { id: 'tree', name: 'Breakdown tree', group: 'Change and flow', also: 'decomposition tree, drill down, driver tree, kpi tree', block: { chart: 'tree', metric: 'revenue', query: 'sales', by: ['region', 'category'], period: 'latest' },
    use: 'Where a total comes from, level by level. The reader opens the parts of interest.', avoid: 'In a printed report, only the open path shows: use a treemap or a table.', read: 'From left to right. The colored path is open; click another part to see what is inside it.',
    data: 'Two to four text columns, from the largest group to the smallest, and one number.', tips: ['Works with rates too: each part shows its own rate.'] },

  { id: 'scatter', name: 'Scatter', group: 'Relationship', also: 'scatter plot, correlation, xy chart', explore: 'Scatter', block: { chart: 'scatter', metrics: ['revenue', 'margin_rate'], query: 'stores', by: 'store' },
    use: 'Do two numbers belong together? One dot per item.', avoid: 'For fewer than about 10 items, use a table.', read: 'A cloud that rises means that both grow together. Dots far from the cloud deserve a look.',
    data: 'One text column with many items and two numbers.', tips: ['Moving together does not prove that one causes the other.'] },
  { id: 'bubble', name: 'Bubble', group: 'Relationship', also: 'bubble chart, three measures', explore: 'Scatter', block: { chart: 'scatter', metrics: ['basket', 'margin_rate', 'revenue'], query: 'stores', by: 'store' },
    use: 'A scatter whose items differ in weight: the third number is the size.', avoid: 'To read the third number exactly, use a table.', read: 'Position first, then size: is a large dot in a bad place?',
    data: 'One text column and three numbers.', tips: [] },
  { id: 'heatmap', name: 'Heatmap', group: 'Relationship', also: 'highlight table, matrix, cross table, pivot', explore: 'Highlight table', block: { chart: 'heatmap', metric: 'orders', query: 'hours', by: 'weekday', split: 'hour', sort: 'data' },
    use: 'High and low over two dimensions at once, such as weekday and hour.', avoid: 'For one dimension, use bars.', read: 'The darker the cell, the higher the value. Look for rows, columns and corners that stand out.',
    data: 'Two text or date columns and one number.', tips: [] },

  { id: 'scatter-trend', name: 'Scatter with trend line', group: 'Relationship', also: 'regression, correlation, r squared, best fit, linear fit', explore: 'Scatter', block: { chart: 'scatter', metrics: ['revenue', 'margin_rate'], query: 'stores', by: 'store', layers: ['trend', 'average'] },
    use: 'Does one number go with the other, and how closely?', avoid: 'Below about 15 items the line says little.', read: 'The line is the best straight fit. R² near 1: the dots follow it, near 0: they do not. The dashed lines are the averages.',
    data: 'As a scatter: one text column and two numbers.', tips: ['Two numbers that move together need not cause each other.', 'Drag over some dots to zoom in.'] },
  { id: 'scatter3d', name: '3D scatter', group: 'Relationship', also: '3d, three dimensional, xyz, point cloud, rotate', block: { chart: 'scatter3d', metrics: ['revenue', 'margin_rate', 'basket'], query: 'stores', by: 'store', split: 'region' },
    use: 'Explore how three numbers go together: groups, outliers.', avoid: 'To read values, or on paper, use a bubble chart or two scatters.', read: 'Drag to turn it, or use the arrow keys. The thin line shows where a dot stands on the floor.',
    data: 'One text column and three numbers. A second text column gives the dots a color.', tips: ['For analysis on a screen. Dots in front hide those behind, so never show it without the chance to turn it.'] },
  { id: 'surface', name: '3D surface', group: 'Relationship', also: '3d, landscape, mesh, response surface, rotate', block: { chart: 'surface', metric: 'orders', query: 'hours', by: 'hour', split: 'weekday', sort: 'data' },
    use: 'The landscape of one number over two ordered scales.', avoid: 'To compare cells or to print, use a heatmap: nothing is hidden there.', read: 'The higher and darker, the larger. Drag to turn it, or use the arrow keys.',
    data: 'Two columns with an order (hour, price, age) and one number for every pair.', tips: ['Only for scales with an order: between two regions there is no slope.'] },

  { id: 'histogram', name: 'Histogram', group: 'Distribution', also: 'distribution, frequency, bins', explore: 'Histogram', block: { chart: 'histogram', metric: 'order_value', query: 'orders', by: 'order_id' },
    use: 'How a value is spread: what is usual, what is rare.', avoid: 'To compare groups, use a box plot. For fewer than 20 items, use bars.', read: 'Each bar counts the items in its range. The dashed line is the median: half are below, half above.',
    data: 'One row per item that is counted (order, store, customer) and one number.', tips: ['An average hides two peaks; this chart shows them.'] },
  { id: 'box', name: 'Box plot', group: 'Distribution', also: 'box and whisker, quartiles, spread, outliers', explore: 'Box plot', block: { chart: 'box', metric: 'order_value', query: 'orders', by: 'region', split: 'order_id' },
    use: 'Compare the spread of several groups and find outliers.', avoid: 'For readers who do not know it, start with a histogram.', read: 'The line in the box is the median, the box is the middle half of the items, single dots are outliers.',
    data: 'A text column for the group, a column for the item inside it, and one number.', tips: [] },

  { id: 'violin', name: 'Violin plot', group: 'Distribution', also: 'density, kernel density, kde, shape of the distribution', block: { chart: 'violin', metric: 'order_value', query: 'orders', by: 'region', split: 'order_id' },
    use: 'Compare the shape of the spread between groups.', avoid: 'Below about 30 items per group, use a box plot.', read: 'The wider the shape, the more items have that value. The dot is the median, the thick line the middle half.',
    data: 'A text column for the group, a column for the item inside it, and one number.', tips: ['Shows two peaks that a box plot hides.', 'The shape is smoothed and ends at the lowest and the highest value there is.'] },
  { id: 'ridge', name: 'Ridgeline', group: 'Distribution', also: 'joy plot, joyplot, density per group, kde', block: { chart: 'ridge', metric: 'order_value', query: 'orders', by: 'weekday', split: 'order_id', sort: 'data' },
    use: 'How a spread moves over many groups or over the months.', avoid: 'For 2 to 5 groups, use a violin plot. For exact values, use a box plot.', read: 'Each hill is one group, all on one scale: further right is higher. The short line is the median.',
    data: 'A text or date column for the group, a column for the item inside it, and one number.', tips: ['Best for groups with an order: months, weekdays, ages.'] },

  { id: 'map', name: 'Map with points', group: 'Places and plans', also: 'bubble map, geo, location, stores map', explore: 'Map', block: { chart: 'map', metric: 'revenue', query: 'stores', by: 'store', lat: 'lat', lon: 'lon' },
    use: 'Where things are and how large: stores, customers, deliveries.', avoid: 'When the place does not matter to the question, use bars.', read: 'North is up. The larger the point, the higher the value.',
    data: 'One text column, its latitude and longitude in degrees, and one number.', tips: ['No streets under the points: a report loads nothing from the internet.', 'For colored regions, use Filled map in Explore, with a map from Settings → Maps.'] },
  { id: 'gantt', name: 'Timeline', group: 'Places and plans', also: 'gantt, project plan, schedule, roadmap', block: { chart: 'gantt', metric: 'done', query: 'plan', by: 'task', end: 'end_date' },
    use: 'Tasks with a start and an end, and how far each one is.', avoid: 'For single dates without a length, use a table.', read: 'The bar runs from the first to the last day, the dark part is done. The dashed line is today.',
    data: 'One row per task: its name, first day, last day, and a percentage done.', tips: ['Sorted by start; "sort": "data" keeps the order of the query.'] },

  { id: 'table', name: 'Table', group: 'Detail', also: 'grid, list, details', explore: 'Text table', block: { chart: 'table', metrics: ['revenue', 'orders', 'margin_rate', 'basket'], query: 'sales', by: 'region', compare: 'previous_year' },
    use: 'Exact values to look up, with several numbers per row.', avoid: 'For a trend or a comparison at a glance, use a chart.', read: 'Click a heading to sort. The last line is the total, calculated on all rows.',
    data: 'One to four text columns and up to ten numbers.', tips: ['At the end of a page, for those who want to check.'] },
  { id: 'sparktable', name: 'Table with trends', group: 'Detail', also: 'sparkline table, trend table, scorecard table', block: { chart: 'sparktable', metrics: ['revenue', 'margin_rate'], query: 'sales', by: 'region', compare: 'previous_year' },
    use: 'Many items at once: the value now, the change, and the way there.', avoid: 'For one item, use a big number or a line.', read: 'The small line has its own scale per row: compare shapes, not heights. The numbers are of the latest period.',
    data: 'One text column, a date column and one to four numbers.', tips: ['Replaces a wall of small charts.'] },
  { id: 'rank', name: 'Top list', group: 'Detail', also: 'ranking, top 5, top n, leaderboard', explore: 'Bars', block: { chart: 'rank', metric: 'revenue', query: 'stores', by: 'store', top: 8 },
    use: 'The first few items: best stores, products, customers.', avoid: 'When every item counts, use bars or a table.', read: 'Number 1 is the largest.',
    data: 'One text column and one number.', tips: ['Set "sort": "asc" for the lowest ones.'] },
];
var BY: Dict<Entry> = {}; ENTRIES.forEach(function (e) { BY[e.id] = e; });
/** The entry that speaks for a chart of the Builder or of a declared page. */
function ofChart(chart: string) { return BY[chart] || ENTRIES.filter(function (e) { return e.block.chart === chart; })[0] || null; }
var own = function (o: any, k: string) { return Object.prototype.hasOwnProperty.call(o, k); };

/** How large a chart is on a report page: columns of 12 and height in px (reportpage.ts draws them so; a test compares the two). */
var SIZE: Dict<[number, number]> = { kpi: [3, 156], gauge: [3, 156], line: [8, 340], area: [8, 340], bar: [6, 340], stacked: [8, 340], combo: [8, 380], hbar: [6, 340], rank: [5, 340], donut: [4, 340], bullet: [4, 340], waterfall: [6, 360], funnel: [5, 320], scatter: [6, 360], heatmap: [12, 380],
  variance: [6, 340], dumbbell: [6, 340], slope: [5, 360], butterfly: [6, 340], radar: [5, 380], cumulative: [8, 340], share: [8, 340], multiples: [12, 400], bump: [8, 340], calendar: [12, 280], treemap: [6, 380], sunburst: [6, 400], mekko: [8, 380], pareto: [8, 360], tree: [12, 400], sankey: [8, 400], histogram: [6, 340], box: [6, 360], violin: [6, 360], ridge: [6, 400], scatter3d: [6, 440], surface: [6, 440], map: [6, 420], gantt: [12, 400], sparktable: [8, 380], table: [12, 480] };

/** The size of an entry: one chart per group takes the whole width. */
var FACET: [number, number] = [12, 440], sizeOf = function (e: Entry): [number, number] { return e.block.facet ? FACET : SIZE[e.block.chart]; };

/* ── looking things up ─────────────────────────────────────────────────── */
var plain = function (s: any) { return String(s || '').trim().toLowerCase(); };
/** Entries whose name, group, use or other names hold every word that was asked for; the ones that say it in their name come first. */
/** Words that say nothing about the chart: «show me the share of sales by region». */
var FILLER = 'a an and are as at by chart charts do for from how i in is it me my of on or our per show the to want what which with'.split(' ');
/** The charts for a question. Those that have every word come first; when none has all of them, those with the most words. */
function search(query: any, group?: any) {
  var all = plain(query).split(/[^\p{L}\p{N}\/]+/u).filter(Boolean), g = plain(group), words = all.filter(function (w) { return FILLER.indexOf(w) < 0; });
  if (!words.length) words = all;
  var found = ENTRIES.filter(function (e) { return !g || plain(e.group) === g; }).map(function (e, i) {
    var near = plain(e.name + ' ' + e.id + ' ' + e.also), far = near + ' ' + plain(e.group + ' ' + e.use + ' ' + e.data + ' ' + e.tips.join(' ')), has = function (t: string) { return words.filter(function (w) { return t.indexOf(w) >= 0; }).length; };
    return { e: e, n: has(far), near: has(near), i: i };
  });
  var most = Math.max.apply(null, [0].concat(found.map(function (x) { return x.n; })));
  if (words.length && !most) return [];
  return found.filter(function (x) { return x.n === most; }).sort(function (a, b) { return b.near - a.near || a.i - b.i; }).map(function (x) { return x.e; });
}
/** The block as rows.ts wants it: what reportpage.plan does with a block of a package. */
function planned(b: Dict) {
  var list = function (x: any) { return x === undefined ? [] : Array.isArray(x) ? x : [x]; }, by = list(b.by), m = /^(query|metric):(.+)$/.exec(b.compare || ''), cmp = b.compare ? m ? { kind: m[1], ref: m[2] } : { kind: b.compare } : null, time = b.time || TIME[b.query] || '';
  return { id: 'sample', chart: b.chart, metrics: list(b.metrics || b.metric), query: b.query, by: by, split: b.split || '', facet: b.facet || '', layers: (b.layers || []).map(SH.layerOf), compare: cmp, time: time, end: b.end || '', lat: b.lat || '', lon: b.lon || '', grain: b.grain || '', period: b.period || (cmp && /^previous/.test(cmp.kind) && by[0] !== time ? 'latest' : 'all'), sort: b.sort || '', top: b.top || 0, title: '' };
}
var defs = M.compile(METRICS as any[], {}), metrics: Dict = {}; METRICS.forEach(function (m) { metrics[m.id] = m; });
/** The numbers of an entry over the sample rows, and what the drawing needs. hover: how the page shows a tooltip. */
function sample(id: string, hover?: any): { v: any; X: any } {
  var b = planned(BY[id].block), F = R.formats({ currency: 'USD' }), rows: Dict = {}, columns: Dict = {}, metric = function (m: any, rs: any) { return defs.value(m, rs); }, pal: Dict = {};
  rows[b.query] = rowsOf(b.query); columns[b.query] = Object.keys(rows[b.query][0]);
  var time = TIME[b.query], X: Dict = { rows: rows, columns: columns, metric: metric, metrics: metrics, filters: [], state: {}, period: time ? { main: { from: '2025-01-01', to: '2027-01-01' } } : null, format: F, look: {}, today: '2026-11-04',
    palette: function (col: any) { return pal[col] || (pal[col] = R.palette(col, R.colouredBy(b) === col ? [{ rows: rows[b.query], value: function (rs: any) { return metric(b.metrics[0], rs); } }] : [], {})); } };
  var v: Dict = R.build(b, X), D: Dict = { format: F, hover: hover || function () {}, axis: R.axis, block: b, metrics: metrics, labels: LABELS, title: BY[id].name, sort: R.sortOf(b, {}) };
  v.X = D; return { v: v, X: D };
}
/** The columns the block reads, and three rows as they look. */
function needs(e: Entry) {
  var b = planned(e.block), cols: string[] = [], add = function (c: any) { if (c && cols.indexOf(c) < 0) cols.push(c); }, ms = b.metrics.concat(b.compare && b.compare.kind === 'metric' ? [b.compare.ref] : []);
  if (b.compare || b.period === 'latest' || e.block.chart === 'sparktable') add(b.time);
  b.by.forEach(add); [b.split, b.facet, b.chart === 'gantt' ? b.time : '', b.end, b.lat, b.lon].forEach(add); ms.forEach(function (m: string) { defs.columns(m).forEach(add); });
  return { columns: cols, metrics: ms.map(function (m: string) { return metrics[m]; }), rows: rowsOf(b.query).slice(0, 3).map(function (r) { var o: Dict = {}; cols.forEach(function (c) { o[c] = r[c]; }); return o; }) };
}
function catalog(query?: any, group?: any) { return search(query, group).map(function (e) { return { id: e.id, name: e.name, group: e.group, use_when: e.use, avoid_when: e.avoid, data: e.data }; }); }
/** All an AI has to know to use a chart. */
function card(id: string) {
  if (!own(BY, id)) return null;
  var e = BY[id], n = needs(e), time = TIME[e.block.query];
  return { id: e.id, name: e.name, group: e.group, other_names: e.also, use_when: e.use, avoid_when: e.avoid, how_people_read_it: e.read, data: e.data, tips: e.tips,
    block: e.block, metrics: n.metrics, example_rows: n.rows, size: { w: sizeOf(e)[0], h: sizeOf(e)[1] }, query_time: time && n.columns.indexOf(time) >= 0 ? time : undefined, explore: e.explore, dashboard_builder_chart: e.block.chart };
}

export = { GROUPS: GROUPS, ENTRIES: ENTRIES, byId: BY, ofChart: ofChart, SIZE: SIZE, sizeOf: sizeOf, search: search, catalog: catalog, card: card, sample: sample, needs: needs, planned: planned, METRICS: METRICS, LABELS: LABELS, TIME: TIME, rowsOf: rowsOf, queries: Object.keys(ROWS) };
