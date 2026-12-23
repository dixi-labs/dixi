// cockpit-core/age.js: whether the data of a report is old, by how often the report comes.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cadence, age } = require('../cockpit-core/age.js');

const TODAY = '2026-12-22';
const rule = (on, more) => Object.assign({ enabled: on, times: ['09:30'] }, more);
const sched = (d, w, m, dows, doms) => ({ enabled: d || w || m, daily: rule(d), weekly: rule(w, { dows: dows || [1] }), monthly: rule(m, { doms: doms || [1] }), dates: rule(false) });
const file = (periods, today) => { const every = cadence(true, null, periods); return age({ external: true, every, period: periods.slice().sort().pop(), fresh: null, today: today || TODAY }); };

test('an uploaded monthly report is up to date until the month after next', () => {
  const a = file(['2026-11-01']);
  assert.deepEqual([a.every, a.state, a.text, a.late], ['month', 'ok', 'Nov 2026', false], '51 days, and still the latest month');
  assert.equal(file(['2026-11-01'], '2027-01-05').state, 'warn', 'December is not there yet');
  assert.deepEqual([file(['2026-11-01'], '2027-02-01').state, file(['2026-11-01'], '2027-02-01').late], ['old', true]);
  assert.equal(file(['2026-09-30', '2026-10-31', '2026-11-30']).text, 'Nov 2026', 'month ends are monthly too');
  assert.deepEqual([file(['2026-04-01', '2026-07-01']).every, file(['2026-04-01', '2026-07-01']).text, file(['2026-04-01', '2026-07-01']).state], ['quarter', 'Q3 2026', 'ok']);
});

test('uploaded weekly and daily reports keep days', () => {
  assert.deepEqual([file(['2026-12-07', '2026-12-14']).state, file(['2026-12-07', '2026-12-14']).text], ['ok', '8 days']);
  assert.equal(file(['2026-11-30', '2026-12-07']).state, 'old');
  assert.deepEqual([file(['2026-12-21']).text, file(['2026-12-22']).text, file(['2026-12-10']).state], ['Yesterday', 'Today', 'old']);
  assert.equal(cadence(true, null, ['2026-11-30', '2026-12-01', '2026-12-02']), 'day', 'the 1st among other days is not a month');
  assert.equal(file([]), null);
});

test('a report Dixi refreshes follows its schedule', () => {
  assert.deepEqual([cadence(false, sched(true)), cadence(false, sched(false, true)), cadence(false, sched(false, false, true)), cadence(false, sched(false)), cadence(false, sched(false, true, false, [1, 2, 3, 4, 5]))],
    ['day', 'week', 'month', 'day', 'day']);
  const at = (every, period, fresh) => age({ external: false, every, period, fresh: fresh || null, today: TODAY });
  assert.equal(at('month', '2026-12-01').state, 'ok'); assert.equal(at('day', '2026-12-01').state, 'old');
  assert.deepEqual([at('day', '2026-12-22', { behind: 0, text: 't' }).text, at('day', '2026-12-22', { behind: 3, text: 't' }).text, at('day', '2026-12-22', { behind: 3, text: 't' }).state], ['Up to date', '3 days behind', 'warn']);
  assert.deepEqual([at('day', '2026-12-22', { behind: null, empty: true, text: 'x' }).text, at('month', '', null)], ['No data found', null]);
  assert.deepEqual([at('day', '2026-12-10').late, at('day', '2026-12-05').late], [false, true], 'the count of outdated reports still starts after two weeks');
  assert.deepEqual([at('day', '2026-11-30', { behind: 0, text: 't' }).late, at('day', '2026-12-20', { behind: 1180, text: 't' }).late], [false, true], 'measured from the data when it can be, like the badge');
});
