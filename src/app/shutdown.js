'use strict';
// shutdown.js — end the process when Docker asks (SIGTERM: `docker stop`, a new version, a server restart).
// In a container node is process 1, and Linux ignores SIGTERM for process 1 unless the program handles it: Docker then waited
// 10 seconds and killed Dixi, so every update kept the site down that much longer, and what is written on a normal exit
// (report opens of the last 2 seconds, cockpit-core/records.js) was lost.
const REQUESTS_MS = 3000;   // answers being sent (a large download) get this long
const BUSY_MS = 8000;       // a report being refreshed gets this long; must stay below the 10 seconds Docker waits

/** @param {import('http').Server} server
 *  @param {() => boolean} [busy] true while work runs that is worth waiting for */
function onStop(server, busy = () => false) {
  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    const t0 = Date.now();
    let open = true;
    console.log(`[stop] ${signal}: no new requests, finishing what is running`);
    server.close(() => { open = false; });
    const check = () => {
      server.closeIdleConnections();   // browsers keep connections open: without this close() waits for them
      const ms = Date.now() - t0;
      if ((open && ms < REQUESTS_MS) || (busy() && ms < BUSY_MS)) return;
      console.log(`[stop] done after ${ms} ms`);
      process.exit(0);
    };
    setInterval(check, 50);
    check();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
module.exports = { onStop };
