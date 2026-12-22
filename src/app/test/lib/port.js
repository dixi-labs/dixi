// A free port for the Dixi a test file starts. Test files run at the same time: asking the system for «any free port», closing it
// and handing the number over lets two files (or a passing connection) end up on the same one. So a port is claimed first, with
// a folder in the temp directory (creating one succeeds for one process only), below the range the system gives out by itself
// (32768 and up on Linux, 49152 on Windows).
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const claimed = [];
process.on('exit', () => claimed.forEach((d) => { try { fs.rmdirSync(d); } catch (e) { /* already gone */ } }));

const canListen = (port) => new Promise((ok) => {
  const s = net.createServer();
  s.once('error', () => ok(false));
  s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
});

async function freePort() {
  for (let i = 0; i < 500; i++) {
    const port = 12000 + Math.floor(Math.random() * 20000), dir = path.join(os.tmpdir(), `dixi-test-port-${port}`);
    try { fs.mkdirSync(dir); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    claimed.push(dir);
    if (await canListen(port)) return port;
  }
  throw new Error('no free port');
}

module.exports = { freePort };
