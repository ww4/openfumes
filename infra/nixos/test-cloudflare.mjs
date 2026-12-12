// Stands in for Cloudflare in the test: the keys of an Access team, and its groups, and for Postmark. Writes a valid login to /run/login.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';

const { AUD, TEAM } = process.env;
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const login = (aud) => {
  const text = `${part({ alg: 'RS256', kid: 'k' })}.${part({ iss: `https://${TEAM}.cloudflareaccess.com`, aud: [aud], email: 'owner@example.com', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(privateKey, 'base64url')}`;
};
let groups = [];
// A bucket, for the copies outside the server
const bucket = new Map();
createServer({ key: readFileSync('cf.key'), cert: readFileSync('cf.crt') }, async (req, res) => {
  const answer = (value) => res.end(JSON.stringify(value));
  if (req.headers.host.endsWith('.r2.cloudflarestorage.com')) {
    const { pathname, searchParams } = new URL(req.url, 'https://x');
    const name = pathname.replace('/copies/', '');
    if (!req.headers.authorization?.startsWith(`AWS4-HMAC-SHA256 Credential=${'1'.repeat(32)}/`)) return res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
    if (req.method === 'PUT') {
      const parts = [];
      for await (const part of req) parts.push(part);
      bucket.set(name, Buffer.concat(parts));
      return res.end();
    }
    if (searchParams.has('list-type')) return res.end(`<R>${[...bucket.keys()].map((key) => `<Contents><Key>${key}</Key></Contents>`).join('')}</R>`);
    const stored = bucket.get(name);
    if (!stored) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-length': stored.length }).end(req.method === 'HEAD' ? undefined : stored);
  }
  if (req.headers.host === 'api.postmarkapp.com') {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.headers['x-postmark-server-token'] !== '0123abcd-0000-4000-8000-00000000abcd') return answer({ ErrorCode: 10, Message: 'Bad token' });
    appendFileSync('postmark.jsonl', `${body}\n`);
    return answer({ ErrorCode: 0, MessageID: `m${Date.now()}` });
  }
  if (req.url === '/cdn-cgi/access/certs') return answer({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
  if (req.headers.authorization !== `Bearer ${'t'.repeat(40)}`) return answer({ success: false, errors: [{ message: 'Authentication error' }] });
  let body = '';
  for await (const chunk of req) body += chunk;
  if (req.url.endsWith('/email/sending/send')) {
    appendFileSync('mail.jsonl', `${body}\n`);
    return answer({ success: true, result: {} });
  }
  if (req.method === 'POST') groups.push({ id: 'g1', exclude: [], require: [], ...JSON.parse(body) });
  if (req.method === 'PUT') groups = groups.map((g) => (req.url.endsWith(`/${g.id}`) ? { id: g.id, ...JSON.parse(body) } : g));
  writeFileSync('group.json', JSON.stringify(groups));
  answer({ success: true, result: req.method === 'GET' ? groups : groups[0] });
}).listen(443, '0.0.0.0', () => {
  writeFileSync('login-elsewhere', login('another application'));
  writeFileSync('login', login(AUD));
});
