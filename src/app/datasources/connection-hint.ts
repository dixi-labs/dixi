/** Why a connection failed, said as what to do about it; '' when the reason is not a common one. The Connections page and Health
 *  say the same. It also runs in the browser (connectors.ts writes it into its page), so it uses nothing from outside. */
function connectionHint(type: string, err: string) {
  const e = String(err || '');
  if (/jobs\.create|bigquery\.jobs/i.test(e)) return 'Missing role BigQuery Job User on the billing project.';
  if (/tables\.getData|Access Denied: (Table|Dataset)|bigquery\.tables/i.test(e)) return 'Missing BigQuery Data Viewer on the dataset.';
  if (/not shared publicly/i.test(e)) return 'The sheet is not shared as "Anyone with the link".';
  if (/address redirects/i.test(e)) return 'The address redirects. Use the final address or a path.';
  if (/has not been used|is disabled|SERVICE_DISABLED|API.*not enabled/i.test(e)) return 'The Google API is not enabled for this project.';
  if (type === 'gsheet' && /permission|PERMISSION_DENIED|403/i.test(e)) return 'No access to the sheet. Share it with the service account email, or sign in with an account that can open it.';
  if (/invalid_grant|expired or was revoked|sign in again/i.test(e)) return 'The sign-in has expired. Sign in again.';
  if (/password authentication failed|Login failed|Access denied for user|incorrect username or password|JWT token is invalid|ORA-01017|AUTHENTICATION_FAILED|Authentication failed: password|InvalidAccessKeyId|SignatureDoesNotMatch|UnrecognizedClientException|InvalidSignatureException/i.test(e)) return 'Incorrect user, password or key.';
  if (/NoSuchBucket|specified bucket does not exist/i.test(e)) return 'The bucket does not exist. Check its name and region.';
  if (/AccessDenied\b/.test(e)) return 'Access denied. The key needs the right to list the bucket and to read its files.';
  if (/NJS-533|ORA-12660/.test(e)) return 'The database and this connection do not agree on encryption. Check the Encryption setting.';
  if (/ORA-12514|NJS-518|service .* is not registered/i.test(e)) return 'The service name is not known to this server. Check it with the database administrator.';
  if (/ECONNREFUSED|NJS-503|NJS-510|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|timed? ?out|fetch failed/i.test(e)) return 'The server cannot be reached. Check the host, the port and that its firewall allows the Dixi server.';
  if (/SSL|TLS|certificate|self.signed/i.test(e)) return 'Encryption mismatch. Check the SSL setting.';
  if (/HTTP 401|HTTP 403|Unauthorized|Forbidden/i.test(e)) return 'Access denied. Check the token or the permissions.';
  if (/HTTP 404|not found/i.test(e)) return 'Not found. Check the address, ID or name.';
  return '';
}

export { connectionHint };
