// lib/rowsbridge.ts — how a report in a frame asks for the rows of its detail tables.
//
// The page of a report has no session and no network: it runs in a sandbox, and a page with a detail table is always closed (lib/appnet.ts).
// So it asks the page of Dixi around it with a message, and that one asks reports/rows.ts with the session of the reader. The message names
// a table, columns and values. Which report it is about is decided here, from the address this page gave to the frame.
//
// Only pages with a person signed in have this: the report alone, in a live frame, next to the assistant, in a workspace. Each of them
// says with frame-src what may stand in the frame, so no other site gets there and asks in the name of the report. A share link, a
// downloaded file and an e-mail do not have it: viz/detail.ts says so when nobody answers.

/** Runs in Dixi's page, for every frame in it: a live report loads its next copy in a second one. One question per table at a time: a newer
 *  one stops the one before it, which stops it at the source too. */
const SCRIPT = `(function () {
  var all = new Map();
  addEventListener('message', function (e) {
    var d = e.data, f = e.source && [].filter.call(document.querySelectorAll('iframe'), function (x) { return x.contentWindow === e.source; })[0];
    if (!f || !d || d.dixi !== 'rows' || (e.origin !== 'null' && e.origin !== location.origin)) return;
    var u = new URL(f.src, location.href), key = String(d.block) + (d.count ? '#' : ''), to = e.source;
    var say = function (m) { m.dixi = 'rows-answer'; m.n = d.n; to.postMessage(m, '*'); };      // '*': a sandboxed page has no address of its own
    if (!all.has(to)) all.set(to, {});
    var now = all.get(to);
    if (now[key]) now[key].abort();
    if (!d.count && now[key + '#']) now[key + '#'].abort();      // the number of rows of a question that is no longer on the screen
    if (d.stop) { delete now[key]; return; }
    var c = now[key] = new AbortController();
    say({ got: true });
    fetch(u.origin + u.pathname + '/_rows', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: c.signal,
      body: JSON.stringify({ block: d.block, filters: d.filters, sort: d.sort, count: d.count === true, fresh: d.fresh === true, as: u.searchParams.get('as') || undefined }) })
      .then(function (r) {
        return r.json().catch(function () { return { error: r.status === 401 ? 'Your session has ended. Reload the page and sign in again.' : 'Dixi did not answer (HTTP ' + r.status + ').' }; })
          .then(function (j) { say({ ok: r.ok, status: r.status, body: j }); });
      })
      .catch(function (x) { if (x.name !== 'AbortError') say({ ok: false, status: 0, body: { error: 'Dixi cannot be reached. Check the network connection.' } }); });
  });
})();`;

export = { SCRIPT };
