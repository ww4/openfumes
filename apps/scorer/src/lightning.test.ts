import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { makeProviderLookup } from './lightning.js';
import { keys } from './testing.js';

const provider = 'c'.repeat(64);
const profile = (content: object) => finalizeEvent({ kind: 0, created_at: 1, tags: [], content: JSON.stringify(content) }, keys.a);
const reporter = getPublicKey(keys.a);

test('finds the key behind a Lightning address, and remembers it for a day', async () => {
  const fetchJson = vi.fn(async (_url: string) => ({ allowsNostr: true, nostrPubkey: provider }));
  let now = 0;
  const lookup = makeProviderLookup({ findProfile: async () => profile({ lud16: 'joe@wallet.example' }), fetchJson, now: () => now });
  expect(await lookup(reporter)).toBe(provider);
  expect(fetchJson).toHaveBeenCalledWith('https://wallet.example/.well-known/lnurlp/joe');
  now = 86_399;
  await lookup(reporter);
  expect(fetchJson).toHaveBeenCalledOnce();
  now = 86_400;
  await lookup(reporter);
  expect(fetchJson).toHaveBeenCalledTimes(2);
});

test.each<[string, object | null, unknown]>([
  ['no profile', null, {}],
  ['no Lightning address', { name: 'Joe' }, {}],
  ['a malformed address', { lud16: 'not an address' }, {}],
  ['an address with a path', { lud16: 'joe@wallet.example/../x' }, {}],
  ['a provider without zaps', { lud16: 'joe@wallet.example' }, { allowsNostr: false, nostrPubkey: provider }],
  ['a provider with a bad key', { lud16: 'joe@wallet.example' }, { allowsNostr: true, nostrPubkey: 'x' }],
])('%s gives null', async (_name, content, answer) => {
  const lookup = makeProviderLookup({ findProfile: async () => (content ? profile(content) : null), fetchJson: async () => answer, now: () => 0 });
  expect(await lookup(reporter)).toBeNull();
});
