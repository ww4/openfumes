// Stands in for Cloudflare in the test: the keys of an Access team, and its groups. Writes a valid login to /run/login.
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
createServer({ key: readFileSync('cf.key'), cert: readFileSync('cf.crt') }, async (req, res) => {
  const answer = (value) => res.end(JSON.stringify(value));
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
}).listen(443, '127.0.0.1', () => {
  writeFileSync('login-elsewhere', login('another application'));
  writeFileSync('login', login(AUD));
});
