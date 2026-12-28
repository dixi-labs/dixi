// private-net.ts — which addresses belong to the network Dixi stands in: this machine, other containers, the office, the metadata service of
// the cloud. Connections added by people who are not admins may not reach them (DIXI_BLOCK_PRIVATE, datasources/connectors.ts).
//
//   isPrivate(ip) · hostIn(text) → the host of what somebody typed, or '' · install() → every socket of this process is checked
//
// Checking the name once and connecting later is not enough: the name can answer with another address the second time, a server can
// redirect, and a driver can follow a link its server sent. So install() sits where all of them pass: Socket.connect. The address that was
// checked is the address that is used.

import type { Dict, Fn } from '../types/core.js';
import net = require('node:net');
import dns = require('node:dns');

const LIST = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4]] as [string, number][]) LIST.addSubnet(a, n, 'ipv4');
// 64:ff9b:: and 2002: carry an IPv4 address inside.
for (const [a, n] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16]] as [string, number][]) LIST.addSubnet(a, n, 'ipv6');

/** Anything that is not a plain public address counts as private. */
function isPrivate(ip: string) {
  const v = String(ip || '').replace(/%.*$/, ''), f = net.isIP(v);
  if (!f) return true;
  if (f === 4) return LIST.check(v, 'ipv4');
  // ::ffff:127.0.0.1, also written ::ffff:7f00:1
  const m = /^::(?:ffff:(?:0:)?)?(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(v);
  if (m) { const h = parseInt(m[2] || '0', 16), l = parseInt(m[3] || '0', 16); if (LIST.check(m[1] || [h >> 8, h & 255, l >> 8, l & 255].join('.'), 'ipv4')) return true; }
  return LIST.check(v, 'ipv6');
}
/** The host in «https://db.example.com:5432/x», «db.example.com», «::1» or «[::1]:8123». '' when it cannot be told, or when it hides a name before an @. */
function hostIn(text: any) {
  const t = String(text || '').trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  if (net.isIP(t)) return t;
  const head = t.split(/[/?#\\]/)[0];
  if (!head || /[@\s]/.test(head)) return '';
  const b = /^\[([^\]]+)\](?::\d*)?$/.exec(head); if (b) return net.isIP(b[1]) ? b[1] : '';
  return /^[^:[\]]+(:\d*)?$/.test(head) ? head.split(':')[0] : '';
}
const no = (host: string) => Object.assign(new Error(`"${host}" is on a private network. Only an admin can add connections to private addresses.`), { code: 'EDIXIPRIVATE' });

let installed = false;
/** allow = «host:port» of the forward proxy (HTTPS_PROXY): it usually stands inside. */
function install(allow: string[] = []) {
  if (installed) return; installed = true;
  const connect: Fn = net.Socket.prototype.connect;
  (net.Socket.prototype as Dict).connect = function (this: net.Socket, ...args: any[]) {
    // Node hands over [options, callback] in one array; people write (options), (port, host) or (path).
    let list = args;
    if (Array.isArray(args[0])) list = args[0];
    let o: Dict;
    if (list[0] && typeof list[0] === 'object') o = list[0];
    else {
      const cb = list.find((x) => typeof x === 'function');
      o = /^\d+$/.test(String(list[0])) ? { port: Number(list[0]), host: typeof list[1] === 'string' ? list[1] : 'localhost' } : { path: String(list[0]) };
      args = cb ? [o, cb] : [o];
    }
    const host = String(o.host || 'localhost').replace(/^\[|\]$/g, '');
    if (allow.includes(`${host}:${o.port}`.toLowerCase())) return connect.apply(this, args);
    const refuse = (name: string) => { process.nextTick(() => this.destroy(no(name))); return this; };
    if (o.path) return refuse('a local socket');
    if (net.isIP(host)) return isPrivate(host) ? refuse(host) : connect.apply(this, args);
    const ask: Fn = o.lookup || dns.lookup;
    o.lookup = (name: string, opts: any, cb: Fn) => ask(name, opts, (e: any, found: any, family: any) => {
      if (e) return cb(e);
      const all = Array.isArray(found) ? found.map((x: Dict) => x.address) : [found];
      return !all.length || all.some(isPrivate) ? cb(no(name)) : cb(null, found, family);
    });
    return connect.apply(this, args);
  };
}

export = { isPrivate, hostIn, install };
