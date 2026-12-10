import { parseMove } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import type { Identity } from './identity.js';
import { holdingsOf, moveAccount } from './move.js';

const sent = vi.hoisted(() => ({ events: [] as Event[], ok: true }));
vi.mock('../outbox/publish.js', () => ({ publish: async (e: Event) => { sent.events.push(e); return sent.ok; } }));
beforeEach(() => { sent.events = []; sent.ok = true; });

const person = (): Identity => {
  const key = generateSecretKey();
  return { pubkey: getPublicKey(key), source: 'local', fresh: true, sign: async (t) => finalizeEvent(t, key) };
};
const [from, to] = [person(), person()];
const answer = (reporter: object, won: object[] = [], owed: object[] = [], open: object[] = []) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    Response.json(url.includes('/reporters/') ? { movedTo: null, points: 0, accepted: 0, awards: [], ...reporter }
      : url.includes('?reporter=') ? won : url.includes('/claims') ? owed : open)));
const noWait = async () => {};

test('both keys sign the same move', async () => {
  answer({ movedTo: to.pubkey });
  await moveAccount(from, to, noWait);
  expect(sent.events.map(parseMove)).toEqual([
    { ok: true, value: { from: from.pubkey, to: to.pubkey, signedBy: 'from' } },
    { ok: true, value: { from: from.pubkey, to: to.pubkey, signedBy: 'to' } },
  ]);
});

test('if either key does not sign, nothing is sent', async () => {
  answer({});
  const refusing = { ...to, sign: async () => { throw new Error('declined'); } };
  await expect(moveAccount(from, refusing, noWait)).rejects.toThrow('declined');
  expect(sent.events).toEqual([]);
});

test('it is not called done until the scorer has made the move', async () => {
  answer({ movedTo: null });
  await expect(moveAccount(from, to, noWait)).rejects.toThrow('did not make the move');
  sent.ok = false;
  await expect(moveAccount(from, to, noWait)).rejects.toThrow('No relay');
});

test.each<[string, Parameters<typeof answer>, object | null]>([
  ['points', [{ points: 30, accepted: 1 }], { points: 30, accepted: 1, winnings: 0, pledges: 0 }],
  ['winnings and pledges', [{}, [{ status: 'unpaid' }, { status: 'paid' }], [{ status: 'lapsed' }], [{}, {}]], { points: 0, accepted: 0, winnings: 1, pledges: 3 }],
  ['nothing', [{}], null],
  ['nothing left after a move', [{ movedTo: 'x', points: 0 }], null],
])('a key with %s', async (_name, args, expected) => {
  answer(...args);
  expect(await holdingsOf(person().pubkey)).toEqual(expected);
});
