import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event, type EventTemplate } from 'nostr-tools/pure';
import { earlierIdentities, exportNsec, loadIdentity, ownKeys, switchToBrowserKey, switchToRemote } from './identity.js';
import { connectByLink, invite, NotALink, signRemotely } from './remote.js';

/** One relay that passes every event to whoever listens, and hands stored ones to late listeners. */
const relay = vi.hoisted(() => {
  type E = { pubkey: string; tags: string[][] };
  const state = { stored: [] as E[], listeners: new Set<{ p: string; hear: (e: never) => void }>() };
  return Object.assign(state, {
    publish(event: E) {
      state.stored.push(event);
      for (const l of [...state.listeners]) if (event.tags.some((t) => t[0] === 'p' && t[1] === l.p)) queueMicrotask(() => l.hear(event as never));
    },
  });
});

vi.mock('nostr-tools/pool', () => ({
  SimplePool: class {
    mine = new Set<never>();
    subscribe(_: string[], filter: { '#p': string[]; limit?: number }, { onevent }: { onevent: (e: never) => void }) {
      const listener = { p: filter['#p'][0]!, hear: onevent };
      relay.listeners.add(listener);
      this.mine.add(listener as never);
      if (filter.limit !== 0) for (const e of relay.stored) if (e.tags.some((t) => t[1] === listener.p)) queueMicrotask(() => onevent(e as never));
      return { close: () => relay.listeners.delete(listener) };
    }
    publish(_: string[], event: never) { relay.publish(event); return [Promise.resolve('')]; }
    destroy() { for (const l of this.mine) relay.listeners.delete(l); }
  },
}));

const template: EventTemplate = { kind: 1573, created_at: 1796850000, content: '', tags: [['station', 'x']] };
const asked: { method: string; params: string[] }[] = [];

/** A signer app whose own key differs from the person's */
function signerApp(person = generateSecretKey(), sign = (t: EventTemplate) => finalizeEvent(t, person)) {
  const key = generateSecretKey();
  const pubkey = getPublicKey(key);
  const send = (to: string, message: object) =>
    relay.publish(finalizeEvent({ kind: 24133, created_at: 1, tags: [['p', to]], content: encrypt(JSON.stringify(message), getConversationKey(key, to)) }, key));
  relay.listeners.add({
    p: pubkey,
    hear: ((event: Event) => {
      const { id, method, params } = JSON.parse(decrypt(event.content, getConversationKey(key, event.pubkey)));
      asked.push({ method, params });
      const result = { connect: 'ack', get_public_key: getPublicKey(person), switch_relays: 'null', logout: 'ack', sign_event: method === 'sign_event' ? JSON.stringify(sign(JSON.parse(params[0]))) : '' }[method as 'connect'];
      send(event.pubkey, { id, result });
    }) as never,
  });
  const approve = (uri: string) => {
    const { host, searchParams } = new URL(uri.replace('nostrconnect:', 'https:'));
    send(host, { id: '1', result: searchParams.get('secret') });
  };
  return { person: getPublicKey(person), send, approve, link: `bunker://${pubkey}?relay=wss://relay.test&secret=abc` };
}

beforeEach(() => {
  relay.stored.length = 0;
  relay.listeners.clear();
  asked.length = 0;
});

test('an invited signer app signs as the person, and the choice is kept', async () => {
  const app = signerApp();
  const before = await loadIdentity();
  const { uri, connected } = invite(new AbortController().signal);
  expect(uri).toMatch(/^nostrconnect:\/\//);
  app.approve(uri);
  const identity = await switchToRemote(await connected);
  expect(identity).toMatchObject({ pubkey: app.person, source: 'remote', fresh: false });
  expect((await loadIdentity()).pubkey).toBe(app.person);

  const event = await identity.sign(template);
  expect(verifyEvent(event)).toBe(true);
  expect(event.pubkey).toBe(app.person);
  expect(await exportNsec()).toBeNull();
  expect((await earlierIdentities(identity)).map((i) => i.pubkey)).toEqual([before.pubkey]);
  expect(await ownKeys()).toEqual(new Set([before.pubkey, app.person]));
});

test('asks to sign without a prompt only what OpenFumes makes, never posts, profiles or deletions', () => {
  const stop = new AbortController();
  const { uri, connected } = invite(stop.signal);
  connected.catch(() => {});
  stop.abort();
  const kinds = new URL(uri).searchParams.get('perms')!.split(',');
  expect(kinds).toContain('sign_event:1573');
  for (const kind of ['sign_event', 'sign_event:0', 'sign_event:1', 'sign_event:5']) expect(kinds).not.toContain(kind);
});

test('an answer sent while the person was in the signer app still counts', async () => {
  const app = signerApp();
  const { uri, connected } = invite(new AbortController().signal);
  const listening = [...relay.listeners].at(-1)!;
  relay.listeners.delete(listening); // the phone closed the connection
  app.approve(uri);
  document.dispatchEvent(new window.Event('visibilitychange'));
  expect((await connected).pubkey).toBe(app.person);
});

test('an answer without the secret is ignored, and cancelling stops the wait', async () => {
  const stop = new AbortController();
  const { uri, connected } = invite(stop.signal);
  signerApp().send(new URL(uri.replace('nostrconnect:', 'https:')).host, { id: '1', result: 'ack' });
  await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await expect(connected).rejects.toThrow('Cancelled');
  expect(asked).toEqual([]);
});

test('connects with a bunker link, and names the app and what it wants to sign', async () => {
  const app = signerApp();
  const link = await connectByLink(` ${app.link}\n`, () => {});
  expect(link.pubkey).toBe(app.person);
  const { params } = asked.find((a) => a.method === 'connect')!;
  expect(params[1]).toBe('abc');
  expect(params[2]).toContain('sign_event:1573');
  expect(JSON.parse(params[3]!)).toMatchObject({ name: 'OpenFumes' });
});

test.each(['', 'npub1xyz', 'someone@example.com', 'bunker://abc', `bunker://${'a'.repeat(64)}`])('refuses "%s" as a link', async (text) => {
  await expect(connectByLink(text, () => {})).rejects.toBeInstanceOf(NotALink);
});

test('refuses another account, and anything that was not asked for', async () => {
  const person = generateSecretKey();
  const other = await connectByLink(signerApp(person, (t) => finalizeEvent(t, generateSecretKey())).link, () => {});
  await expect(signRemotely(other, template)).rejects.toThrow('another account');
  const changed = await connectByLink(signerApp(person, (t) => finalizeEvent({ ...t, tags: [['station', 'y']] }, person)).link, () => {});
  await expect(signRemotely(changed, template)).rejects.toThrow('something else');
});

test('going back to the browser key tells the signer app and forgets the connection', async () => {
  const before = await loadIdentity();
  await switchToRemote(await connectByLink(signerApp().link, () => {}));
  expect((await switchToBrowserKey()).pubkey).toBe(before.pubkey);
  await vi.waitFor(() => expect(asked.map((a) => a.method)).toContain('logout'));
  expect((await loadIdentity()).source).toBe('local');
});
