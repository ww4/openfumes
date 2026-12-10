// Cloudflare Access: who is looking at a page, and who may open the app.
import { createPublicKey, verify } from 'node:crypto';

const CERTS_MS = 60 * 60_000;
const TIMEOUT_MS = 15_000;

/**
 * Checks the token that Access puts on every request it lets through, so that nobody gets in by a way around Access.
 * https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
 */
export function makeLoginCheck({ team, audience, fetchJson = getJson, now = () => Date.now() }) {
  const issuer = `https://${team}.cloudflareaccess.com`;
  let keys = new Map();
  let fetchedAt = -Infinity;
  /** Returns the person's email address, or null. */
  return async (token) => {
    try {
      const [head, body, signature] = token.split('.');
      const { alg, kid } = JSON.parse(Buffer.from(head, 'base64url'));
      if (alg !== 'RS256' || typeof kid !== 'string') return null;
      // Keys change every few weeks. An unknown one is looked for at once, but not more than once a minute.
      if (now() - fetchedAt > (keys.has(kid) ? CERTS_MS : 60_000)) {
        const found = await fetchJson(`${issuer}/cdn-cgi/access/certs`);
        keys = new Map(found.keys.map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
        fetchedAt = now();
      }
      const key = keys.get(kid);
      if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))) return null;
      const claims = JSON.parse(Buffer.from(body, 'base64url'));
      const seconds = now() / 1000;
      const fits = claims.iss === issuer && [claims.aud].flat().includes(audience)
        && claims.exp > seconds && (claims.nbf ?? 0) <= seconds + 60;
      return fits && typeof claims.email === 'string' ? claims.email : null;
    } catch (error) {
      if (error instanceof CloudflareError) throw error;
      return null;
    }
  };
}

export class CloudflareError extends Error {}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if (!res?.ok) throw new CloudflareError('Cloudflare did not answer');
  return res.json();
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * The Access group whose members may open the app. A token with only "Access: Groups Edit" is enough. Cloudflare
 * replaces a group as a whole, so changes run one after the other, each on a fresh copy, and leave its other rules alone.
 */
export function makeTesters({ account, token, name, api = 'https://api.cloudflare.com/client/v4' }) {
  const url = `${api}/accounts/${account}/access/groups`;
  async function ask(path = '', init = {}) {
    const res = await fetch(url + path, {
      ...init, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }).catch(() => null);
    const answer = await res?.json().catch(() => null);
    if (!answer?.success) throw new CloudflareError(answer?.errors?.[0]?.message ?? 'Cloudflare did not answer');
    return answer.result;
  }
  async function find() {
    const found = (await ask(`?name=${encodeURIComponent(name)}`)).filter((g) => g.name === name);
    if (found.length !== 1) throw new CloudflareError(`${found.length} Access groups are called "${name}"`);
    return found[0];
  }
  const emails = (group) => group.include.flatMap((rule) => (rule.email?.email ? [rule.email.email] : []));

  let last = Promise.resolve();
  const change = (edit) => {
    const run = last.then(async () => {
      const group = await find();
      const include = edit(group.include);
      if (include === group.include) return emails(group);
      // Access refuses a group without rules.
      if (include.length === 0) throw new CloudflareError('The last person cannot be removed');
      const { exclude = [], require = [] } = group;
      return emails(await ask(`/${group.id}`, { method: 'PUT', body: JSON.stringify({ name, include, exclude, require }) }));
    });
    last = run.catch(() => {});
    return run;
  };
  return {
    list: async () => emails(await find()),
    add: (email) => change((rules) => (rules.some((r) => r.email && same(r.email.email, email)) ? rules : [...rules, { email: { email } }])),
    remove: (email) => change((rules) => {
      const kept = rules.filter((r) => !(r.email && same(r.email.email, email)));
      return kept.length === rules.length ? rules : kept;
    }),
    /** Make the group, with its first member. Does nothing if it is there. */
    create: async (first) => {
      if ((await ask(`?name=${encodeURIComponent(name)}`)).some((g) => g.name === name)) return false;
      await ask('', { method: 'POST', body: JSON.stringify({ name, include: [{ email: { email: first } }] }) });
      return true;
    },
  };
}
