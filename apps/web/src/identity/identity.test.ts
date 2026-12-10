import { nsecEncode } from 'nostr-tools/nip19';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type EventTemplate } from 'nostr-tools/pure';
import { earlierIdentities, exportNsec, importNsec, loadIdentity, onIdentityChange, ownKeys, switchToBrowserKey, switchToExtension } from './identity.js';

const template: EventTemplate = { kind: 1573, created_at: 1796850000, content: '', tags: [] };

test('the key is created once, even when two parts of the app ask at the same time', async () => {
  const [a, b] = await Promise.all([loadIdentity(), loadIdentity()]);
  expect(a.source).toBe('local');
  expect(b.pubkey).toBe(a.pubkey);
  expect((await loadIdentity()).pubkey).toBe(a.pubkey);
});

test('a backup restores the same key on a fresh browser', async () => {
  const { pubkey } = await loadIdentity();
  const nsec = (await exportNsec())!;
  const { clear } = await import('idb-keyval');
  await clear();
  expect((await importNsec(` ${nsec}\n`)).pubkey).toBe(pubkey);
  expect((await loadIdentity()).pubkey).toBe(pubkey);
});

test('a key made here is fresh, and a restored one is not', async () => {
  expect((await loadIdentity()).fresh).toBe(true);
  expect((await importNsec((await exportNsec())!)).fresh).toBe(false);
  expect((await loadIdentity()).fresh).toBe(false);
});

test('restoring a key keeps the one it replaces', async () => {
  const first = await loadIdentity();
  const nsec = (await exportNsec())!;
  const other = nsecEncode(generateSecretKey());
  const second = await importNsec(other);
  const earlier = await earlierIdentities(second);
  expect(earlier.map((i) => i.pubkey)).toEqual([first.pubkey]);
  expect(verifyEvent(await earlier[0]!.sign(template))).toBe(true);

  // Going back and forth does not lose or repeat any.
  const back = await importNsec(nsec);
  expect((await earlierIdentities(back)).map((i) => i.pubkey)).toEqual([second.pubkey]);
});

test('a bad backup is refused and leaves the current key alone', async () => {
  const { pubkey } = await loadIdentity();
  await expect(importNsec('nsec1bad')).rejects.toThrow();
  await expect(importNsec('npub1xyz')).rejects.toThrow();
  expect((await loadIdentity()).pubkey).toBe(pubkey);
});

test('signs valid events', async () => {
  const identity = await loadIdentity();
  const event = await identity.sign(template);
  expect(verifyEvent(event)).toBe(true);
  expect(event.pubkey).toBe(identity.pubkey);
});

test('other tabs hear when the key changes', async () => {
  await loadIdentity();
  vi.resetModules();
  const otherTab = await import('./identity.js');
  const heard = new Promise<void>((resolve) => otherTab.onIdentityChange(resolve));
  const { pubkey } = await importNsec(nsecEncode(generateSecretKey()));
  await heard;
  expect((await otherTab.loadIdentity()).pubkey).toBe(pubkey);
  expect(typeof onIdentityChange(() => {})).toBe('function');
});

describe('with a NIP-07 extension', () => {
  const key = generateSecretKey();

  test('uses its key and never exports it', async () => {
    vi.stubGlobal('nostr', { getPublicKey: async () => getPublicKey(key), signEvent: async (t: EventTemplate) => finalizeEvent(t, key) });
    const identity = await loadIdentity();
    expect(identity).toMatchObject({ pubkey: getPublicKey(key), source: 'nip07' });
    expect(verifyEvent(await identity.sign(template))).toBe(true);
    expect(await exportNsec()).toBeNull();
    expect(await earlierIdentities(identity)).toEqual([]);
  });

  const extension = (k = key) => ({ getPublicKey: async () => getPublicKey(k), signEvent: async (t: EventTemplate) => finalizeEvent(t, k) });

  test('an extension that appears later is not used until the person says so', async () => {
    const local = await loadIdentity();
    vi.stubGlobal('nostr', extension());
    expect((await loadIdentity()).pubkey).toBe(local.pubkey);
    const switched = await switchToExtension();
    expect(switched).toMatchObject({ pubkey: getPublicKey(key), source: 'nip07' });
    expect((await loadIdentity()).pubkey).toBe(switched.pubkey);
    // What the key of this browser earned can be moved, and both are known to be the same person.
    expect((await earlierIdentities(switched)).map((i) => i.pubkey)).toEqual([local.pubkey]);
    expect(await ownKeys()).toEqual(new Set([local.pubkey, switched.pubkey]));
    expect((await switchToBrowserKey()).pubkey).toBe(local.pubkey);
  });

  test('a tab where the extension does not answer is still the same person, and signs as nobody else', async () => {
    vi.stubGlobal('nostr', extension());
    const { pubkey } = await loadIdentity();
    vi.stubGlobal('nostr', { getPublicKey: async () => { throw new Error('locked'); }, signEvent: async () => { throw new Error('locked'); } });
    const other = await loadIdentity();
    expect(other.pubkey).toBe(pubkey);
    await expect(other.sign(template)).rejects.toThrow('locked');
    vi.stubGlobal('nostr', extension(generateSecretKey()));
    await expect(other.sign(template)).rejects.toThrow('another account');
  });

  test('falls back to a local key when the extension refuses', async () => {
    vi.stubGlobal('nostr', { getPublicKey: async () => { throw new Error('denied'); } });
    expect((await loadIdentity()).source).toBe('local');
  });
});
