import { passMessage, type Pass } from '@openfumes/protocol';
import type { PassesView, PassKeyView } from '@openfumes/scorer/views';
import { PASS_MIN_DAYS, PASSES_PER_PERIOD } from '@openfumes/scoring';
import { get, set, update } from 'idb-keyval';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { ApiError, getReporter, requestNow } from '../api/client.js';
import type { Identity } from '../identity/identity.js';

// One-time passes for anonymous reports. This browser makes the keys and hides them before the server signs them, so
// the server cannot recognise one when it is used. The signatures are from @cloudflare/blindrsa-ts (RFC 9474).

export interface SparePass {
  /** Signs one report and nothing else */
  secretKey: Uint8Array;
  pass: Pass;
  until: number;
}

/** Keys that the server was asked to sign, kept until its answer is here, because asking for others would cost more. */
interface Asked {
  pubkey: string;
  key: PassKeyView;
  items: { secretKey: Uint8Array; prepared: Uint8Array; blinded: string; inverse: Uint8Array }[];
}

const STOCK = 'passes';
const ASKED = 'passes-asked';
const KIND_HTTP_AUTH = 27235;

/** How many reports can be sent anonymously now. */
export async function countPasses(now: number): Promise<number> {
  return ((await get<SparePass[]>(STOCK)) ?? []).filter((p) => p.until > now).length;
}

/** Take a pass out of the stock, the one that runs out first. Null when there is none. */
export async function takePass(now: number): Promise<SparePass | null> {
  let taken: SparePass | null = null;
  await update<SparePass[]>(STOCK, (stock = []) => {
    const [first, ...rest] = stock.filter((p) => p.until > now).sort((a, b) => a.until - b.until);
    taken = first ?? null;
    return rest;
  });
  return taken;
}

/** Put back a pass whose report did not go out. If it did after all, the second use is refused and nothing else happens. */
export function giveBack(pass: SparePass): Promise<void> {
  return update<SparePass[]>(STOCK, (stock = []) => [...stock, pass]);
}

let last: Promise<unknown> = Promise.resolve();

/** One at a time, across tabs where the browser supports it, or the same passes would be kept twice. */
function alone(work: () => Promise<void>): Promise<void> {
  const run = last.then(async () => { await (navigator.locks ? navigator.locks.request('openfumes-passes', work) : work()); });
  last = run.catch(() => {});
  return run;
}

/** Ask for new passes and keep them. Throws ApiError with the server's reason when it has none to give. */
export function getPasses(identity: Identity, now: () => number): Promise<void> {
  return alone(() => fetchPasses(identity, now));
}

async function fetchPasses(identity: Identity, now: () => number): Promise<void> {
  const { RSABSSA } = await import('@cloudflare/blindrsa-ts');
  const suite = RSABSSA.SHA384.PSS.Randomized();
  const { keys } = await requestNow<{ keys: PassKeyView[] }>('/v1/passes');
  const key = keys[0];
  if (!key) throw new Error('The server has no key for passes');
  const publicKey = await crypto.subtle.importKey('spki', fromBase64(key.spki), { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify']);

  let asked = await get<Asked>(ASKED);
  if (asked?.pubkey !== identity.pubkey || asked.key.id !== key.id) {
    asked = { pubkey: identity.pubkey, key, items: [] };
    for (let i = 0; i < PASSES_PER_PERIOD; i++) {
      const secretKey = generateSecretKey();
      const prepared = suite.prepare(passMessage(getPublicKey(secretKey)));
      const { blindedMsg, inv } = await suite.blind(publicKey, prepared);
      asked.items.push({ secretKey, prepared, blinded: toBase64url(blindedMsg), inverse: inv });
    }
    await set(ASKED, asked);
  }

  const blinded = asked.items.map((i) => i.blinded);
  const auth = await identity.sign({
    kind: KIND_HTTP_AUTH, created_at: now(), content: '',
    tags: [['u', `${location.origin}/v1/passes`], ['method', 'POST'], ['payload', await sha256(JSON.stringify([key.id, blinded]))]],
  });
  let answer: PassesView;
  try {
    answer = await requestNow<PassesView>('/v1/passes', { auth, keyId: key.id, blinded });
  } catch (error) {
    // Refused, so these were not signed. Anything else may mean that only the answer was lost.
    if (error instanceof ApiError) await set(ASKED, undefined);
    throw error;
  }
  const passes: SparePass[] = [];
  for (const [i, { secretKey, prepared, inverse }] of asked.items.entries()) {
    // Checks the signature as well, so a server cannot slip in one that it would recognise.
    const signature = await suite.finalize(publicKey, prepared, new Uint8Array(fromBase64(answer.signatures[i] ?? '')), inverse);
    passes.push({ secretKey, until: key.until, pass: { keyId: key.id, salt: toHex(prepared.slice(0, 32)), signature: toBase64url(signature) } });
  }
  await update<SparePass[]>(STOCK, (stock = []) => [...stock, ...passes]);
  await set(ASKED, undefined);
}

/**
 * Get passes before they are wanted, for everyone who can have them. Someone who gets them only to use one right away
 * stands out, and the more people have passes, the less one says. Only with a key in this browser, since others ask
 * the person each time.
 */
export async function stockUp(identity: Identity, now: () => number): Promise<void> {
  if (identity.source !== 'local') return;
  await alone(async () => {
    if ((await countPasses(now())) > 0) return;
    const { data, fromCache } = await getReporter(identity.pubkey);
    if (!fromCache && data.days >= PASS_MIN_DAYS) await fetchPasses(identity, now);
  });
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function toBase64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}
