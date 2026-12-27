// aws-sign.ts — signs a request to an AWS API (Signature Version 4), with nothing but node:crypto. Used for Athena and for the
// files of S3 and of the services that speak its language (MinIO, Cloudflare R2, Wasabi…).

import type { Dict } from '../types/core.js';
import crypto = require('node:crypto');

const sha = (v: crypto.BinaryLike) => crypto.createHash('sha256').update(v).digest('hex');
const mac = (key: crypto.BinaryLike, v: string) => crypto.createHmac('sha256', key).update(v).digest();
/** RFC 3986, as AWS wants it: encodeURIComponent leaves !'()* alone. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** o = { method, url, region, service, accessKeyId, secretAccessKey, sessionToken?, headers?, body?, now? } → the headers to send.
 *  The path of the URL must already be encoded the way it is sent (see s3Url). */
function sign(o: Dict): Dict<string> {
  const u = new URL(o.url), now = (o.now ? new Date(o.now) : new Date()).toISOString().replace(/[-:]|\.\d{3}/g, ''), day = now.slice(0, 8), hash = sha(o.body || '');
  const h: Dict<string> = { host: u.host, 'x-amz-date': now, 'x-amz-content-sha256': hash };
  for (const [k, v] of Object.entries<any>(o.headers || {})) h[k.toLowerCase()] = String(v).trim();
  if (o.sessionToken) h['x-amz-security-token'] = o.sessionToken;
  const names = Object.keys(h).sort(), query = [...u.searchParams].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const request = [o.method || 'GET', u.pathname || '/', query, ...names.map((k) => `${k}:${h[k]}`), '', names.join(';'), hash].join('\n');
  const scope = `${day}/${o.region}/${o.service}/aws4_request`, text = ['AWS4-HMAC-SHA256', now, scope, sha(request)].join('\n');
  const key = mac(mac(mac(mac('AWS4' + o.secretAccessKey, day), o.region), o.service), 'aws4_request');
  const out: Dict<string> = { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key, text).toString('hex')}` };
  delete out.host;                                             // fetch sets it, from the same address
  return out;
}

export { sign, enc };
