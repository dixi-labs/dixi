'use strict';
// cockpit-api/ — the addresses behind the cockpit page, one file per screen. Each file takes what it needs from cockpit.js
// (the ledgers and the functions that read and write them) and returns a function that answers a request: true = handled.
// Every address appears in ONE file only, so the order of the files does not matter.
const AREAS = [
  require('./reports.js'),
  require('./packages.js'),
  require('./periods.js'),
  require('./access.js'),
  require('./people.js'),
  require('./workspaces.js'),
  require('./resources.js'),
];

module.exports = (cockpit) => {
  const areas = AREAS.map((make) => make(cockpit));
  return (r) => areas.some((answer) => answer(r));
};
