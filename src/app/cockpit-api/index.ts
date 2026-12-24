// cockpit-api/ — the addresses behind the cockpit page, one file per screen. Each file takes what it needs from
// cockpit-core/ (the ledgers and the rules) and returns a function that answers a request: true = handled.
// Every address appears in ONE file only, so the order of the files does not matter.

import type { Dict } from '../types/core.js';
const AREAS = [
  (require('./reports.js') as typeof import('./reports.js')),
  (require('./packages.js') as typeof import('./packages.js')),
  (require('./periods.js') as typeof import('./periods.js')),
  (require('./access.js') as typeof import('./access.js')),
  (require('./requests.js') as typeof import('./requests.js')),
  (require('./people.js') as typeof import('./people.js')),
  (require('./workspaces.js') as typeof import('./workspaces.js')),
  (require('./resources.js') as typeof import('./resources.js')),
];

export = () => {
  const areas = AREAS.map((make) => make());
  return (r: Dict) => areas.some((answer) => answer(r));
};
