import { finalizeEvent } from 'nostr-tools/pure';
import { cleanName, makeNameLookup } from './people.js';
import { keys } from './testing.js';

const profile = (content: unknown) => finalizeEvent({ kind: 0, created_at: 1, tags: [], content: typeof content === 'string' ? content : JSON.stringify(content) }, keys.a);

test.each<[unknown, string | null]>([
  [{ name: 'joe', display_name: 'Joe Driver' }, 'joe'],
  [{ display_name: 'Joe Driver' }, 'Joe Driver'],
  [{ name: '', display_name: 'Joe' }, 'Joe'],
  [{ name: 42 }, null],
  [{}, null],
  ['{broken', null],
  ['null', null],
])('profile %j gives %j', async (content, name) => {
  expect(await makeNameLookup({ findProfile: async () => profile(content), now: () => 0 })('x')).toBe(name);
});

test.each<[string, string | null]>([
  ['  Joe   Driver ', 'Joe Driver'],
  ['José Ñ', 'José Ñ'],
  ['山田', '山田'],
  ['joe ✅', 'joe'],
  ['joe ✓ ☑️ 🏅', 'joe'],
  ['a\u202Eb\u200Bc\u0007', 'abc'],
  ['line\nbreak', 'linebreak'],
  ['✅', null],
  ['x'.repeat(40), `${'x'.repeat(29)}…`],
  ['user_1+2', 'user_1+2'],
])('%j is shown as %j', (name, shown) => expect(cleanName(name)).toBe(shown));

test('a name is remembered for an hour, and a miss for 10 minutes', async () => {
  let now = 0;
  let found: ReturnType<typeof profile> | null = null;
  const findProfile = vi.fn(async () => found);
  const lookup = makeNameLookup({ findProfile, now: () => now });
  expect(await Promise.all([lookup('x'), lookup('x')])).toEqual([null, null]);
  expect(findProfile).toHaveBeenCalledOnce();
  now = 600;
  found = profile({ name: 'joe' });
  expect(await lookup('x')).toBe('joe');
  now = 600 + 3599;
  await lookup('x');
  expect(findProfile).toHaveBeenCalledTimes(2);
  now = 600 + 3600;
  await lookup('x');
  expect(findProfile).toHaveBeenCalledTimes(3);
});

test('a failing relay gives no name rather than an error', async () => {
  expect(await makeNameLookup({ findProfile: async () => { throw new Error('down'); }, now: () => 0 })('x')).toBeNull();
});
