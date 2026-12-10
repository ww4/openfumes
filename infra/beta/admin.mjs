// The page for approving beta testers. Run by openfumes-admin.service, reached only through Cloudflare Access.
// Approving someone adds them to the Access group whose members may open the app. Cloudflare holds that list, so a
// change made there shows here too.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { CloudflareError, makeLoginCheck, makeTesters } from './access.mjs';

const { env } = process;
const need = (name) => env[name] || (() => { throw new Error(`${name} is not set`); })();
const PORT = Number(env.PORT || 4191);
const REQUESTS = need('REQUESTS_FILE');
const DECLINED = need('DECLINED_FILE');
const APP_URL = need('APP_URL');
const VERSION = env.VERSION || 'unknown';
const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;

const whoIs = makeLoginCheck({ team: need('ACCESS_TEAM'), audience: need('ACCESS_AUD') });
const testers = makeTesters({ account: need('CF_ACCOUNT_ID'), token: need('CF_API_TOKEN'), name: need('ACCESS_GROUP'), api: env.CF_API });

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; /* a blank or half-written line */ }
});

async function overview() {
  const approved = await testers.list();
  const has = new Set(approved.map((e) => e.toLowerCase()));
  // The newest word counts, so someone declined can be approved later, and removed again.
  const declined = new Map(read(DECLINED).map((d) => [d.email.toLowerCase(), d.declined]));
  const requests = read(REQUESTS).map(({ at, email, area }) => ({ at, email, area }));
  const left = requests.filter((r) => !has.has(r.email.toLowerCase()));
  const asked = new Map(requests.map((r) => [r.email.toLowerCase(), r]));
  return {
    waiting: left.filter((r) => !declined.get(r.email.toLowerCase())),
    approved: approved.map((email) => ({ email, at: asked.get(email.toLowerCase())?.at ?? null, area: asked.get(email.toLowerCase())?.area ?? '' })),
    declined: left.filter((r) => declined.get(r.email.toLowerCase())),
    appUrl: APP_URL, version: VERSION,
  };
}

const mark = (email, declined) => appendFileSync(DECLINED, `${JSON.stringify({ at: new Date().toISOString(), email, declined })}\n`, { mode: 0o600, flush: true });
const actions = {
  approve: async (email) => { await testers.add(email); mark(email, false); },
  remove: async (email) => { await testers.remove(email); mark(email, true); },
  decline: async (email) => mark(email, true),
  restore: async (email) => mark(email, false),
};

const files = Object.fromEntries([['/', 'admin.html', 'text/html; charset=utf-8'], ['/admin.js', 'admin.page.js', 'text/javascript'], ['/admin.css', 'admin.css', 'text/css']]
  .map(([path, name, type]) => [path, { type, body: readFileSync(new URL(name, import.meta.url)) }]));

createServer(async (req, res) => {
  const answer = (code, body = '', type = 'application/json') => {
    res.writeHead(code, {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    const who = await whoIs(req.headers['cf-access-jwt-assertion'] ?? '');
    if (!who) return answer(403, { error: 'Log in through Cloudflare Access' });
    if (req.method === 'GET' && files[req.url]) return answer(200, files[req.url].body, files[req.url].type);
    if (req.method === 'GET' && req.url === '/list') return answer(200, await overview());
    const act = req.method === 'POST' && Object.hasOwn(actions, req.url.slice(1)) ? actions[req.url.slice(1)] : null;
    if (!act) return answer(404, { error: 'Not found' });
    // Another site can make a logged-in browser send a form here, but not with this type.
    if (req.headers['content-type'] !== 'application/json') return answer(415, { error: 'Send JSON' });
    let body = '';
    for await (const chunk of req) if ((body += chunk).length > 1000) return answer(413, { error: 'Too long' });
    let email;
    try { email = JSON.parse(body).email; } catch { /* refused below */ }
    if (typeof email !== 'string' || email.length > 200 || !EMAIL.test(email = email.trim())) return answer(400, { error: 'That is not an email address' });
    await act(email);
    return answer(200, await overview());
  } catch (error) {
    if (!(error instanceof CloudflareError)) console.error(error);
    return answer(502, { error: error instanceof CloudflareError ? `Cloudflare: ${error.message}` : 'Something went wrong. See the log' });
  }
}).listen(PORT, '127.0.0.1', () => console.log('Ready'));
