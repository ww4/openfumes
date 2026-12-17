import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import type { Identity } from '../identity/identity.js';
import type { FoundProfile } from '../relay/profile.js';
import { checkAddress, getLightningAddress, setLightningAddress } from './lightning.js';
import { walletWarning } from './LightningAddress.js';

const found = vi.hoisted(() => ({ current: null as FoundProfile | null }));
const sent = vi.hoisted(() => ({ calls: [] as { urls: string[]; event: Event }[], ok: true }));
vi.mock('../relay/profile.js', () => ({ findProfile: async () => found.current }));
vi.mock('../outbox/publish.js', () => ({ publishTo: async (urls: string[], event: Event) => { sent.calls.push({ urls, event }); return sent.ok; } }));

const key = generateSecretKey();
const identity = (fresh: boolean): Identity => ({ pubkey: getPublicKey(key), source: 'local', fresh, sign: async (t) => finalizeEvent(t, key) });
const profile = (content: object | string, created_at = 1000) =>
  finalizeEvent({ kind: 0, created_at, tags: [['alt', 'x']], content: typeof content === 'string' ? content : JSON.stringify(content) }, key);

beforeEach(() => {
  sent.calls = [];
  sent.ok = true;
  found.current = { event: null, relays: [], publicAnswers: 3 };
});

test('keeps everything else in the profile, and updates it where it was', async () => {
  found.current = { event: profile({ name: 'Joe', about: 'Drives', nip05: 'x@y.z', lud16: 'old@wallet.com' }), relays: ['wss://public.example'], publicAnswers: 1 };
  await setLightningAddress(identity(false), ' joe@wallet.com ');
  const { event, urls } = sent.calls[0]!;
  expect(JSON.parse(event.content)).toEqual({ name: 'Joe', about: 'Drives', nip05: 'x@y.z', lud16: 'joe@wallet.com' });
  expect(event.tags).toEqual([['alt', 'x']]);
  expect(urls).toContain('wss://public.example');
});

test('a new profile always replaces the old one, even when the clock is behind', async () => {
  const future = Math.floor(Date.now() / 1000) + 5000;
  found.current = { event: profile({}, future), relays: [], publicAnswers: 1 };
  await setLightningAddress(identity(false), 'joe@wallet.com');
  expect(sent.calls[0]!.event.created_at).toBe(future + 1);
});

test.each([
  [0, /could not be loaded/],
  [3, /could erase it/],
])('with an existing Nostr key and no profile from %i public relays, it changes nothing', async (publicAnswers, message) => {
  found.current = { event: null, relays: [], publicAnswers };
  await expect(setLightningAddress(identity(false), 'joe@wallet.com')).rejects.toThrow(message);
  expect(sent.calls).toEqual([]);
});

test('a key made by the app may start a profile, on the app’s own relay only', async () => {
  found.current = { event: null, relays: [], publicAnswers: 0 };
  await setLightningAddress(identity(true), 'joe@wallet.com');
  expect(JSON.parse(sent.calls[0]!.event.content)).toEqual({ lud16: 'joe@wallet.com' });
  expect(sent.calls[0]!.urls).toEqual(['ws://localhost:3000/relay']);
});

test('refuses a malformed address or an unreadable profile', async () => {
  await expect(setLightningAddress(identity(true), 'not-an-address')).rejects.toThrow('Enter a Lightning address like you@wallet.com.');
  found.current = { event: profile('{broken'), relays: [], publicAnswers: 1 };
  await expect(setLightningAddress(identity(false), 'joe@wallet.com')).rejects.toThrow(/could not be read/);
  expect(sent.calls).toEqual([]);
});

test('says when the server did not save it', async () => {
  sent.ok = false;
  await expect(setLightningAddress(identity(true), 'joe@wallet.com')).rejects.toThrow(/did not save/);
});

test('reads an address, or null when there is no usable one', async () => {
  const read = async (content: object | string) => {
    found.current = { event: profile(content), relays: [], publicAnswers: 1 };
    return getLightningAddress('x');
  };
  expect(await read({ lud16: 'Joe@Wallet.com ' })).toBe('joe@wallet.com');
  expect(await read({ lud16: 'nope' })).toBeNull();
  expect(await read('{broken')).toBeNull();
  found.current = { event: null, relays: [], publicAnswers: 3 };
  expect(await getLightningAddress('x')).toBeNull();
});

describe('checking what a wallet takes', () => {
  test('reads the minimum and whether it takes zaps, and asks the right place', async () => {
    const asked: string[] = [];
    const check = await checkAddress(' joe@wallet.com', async (url) => { asked.push(url); return { allowsNostr: true, minSendable: 100_000 }; });
    expect(asked).toEqual(['https://wallet.com/.well-known/lnurlp/joe']);
    expect(check).toEqual({ allowsNostr: true, minSats: 100 });
    expect(await checkAddress('joe@wallet.com', async () => { throw new Error('down'); })).toBeNull();
  });

  test('warns about a wallet that misses small rewards, or cannot be paid at all', () => {
    expect(walletWarning({ allowsNostr: true, minSats: 1 })).toBeNull();
    expect(walletWarning({ allowsNostr: true, minSats: 21 })).toBeNull();
    expect(walletWarning({ allowsNostr: true, minSats: 100 })).toMatch(/takes nothing under 100 sats/);
    expect(walletWarning({ allowsNostr: false, minSats: 1 })).toMatch(/does not accept payments from Nostr/);
    expect(walletWarning(null)).toMatch(/did not answer/);
  });
});
