import { buildMoveTemplate, KIND_CLAIM, type MoveHalf } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, pledgeEvent, reference, reportEvent, SCORER_PUBKEY, station, zapReceipt } from './testing.js';

const provider = generateSecretKey();
const [A, B, C] = [keys.a, keys.b, keys.c].map(getPublicKey) as [string, string, string];
const secret = { [A]: keys.a, [B]: keys.b, [C]: keys.c };

const half = (from: string, to: string, signedBy: MoveHalf['signedBy'], at = NOW): Event =>
  finalizeEvent(buildMoveTemplate({ from, to, signedBy }, at), secret[signedBy === 'from' ? from : to]!);

function setup(db: Db = openDb(':memory:')) {
  const ctx = context([station('osm:node/1'), station('osm:node/2')]);
  let time = NOW;
  const kinds: number[] = [];
  const asked: string[] = [];
  const scorer = new Scorer({
    db, ctx, now: () => time, publish: async (t) => void kinds.push(t.kind),
    providerOf: async (key) => { asked.push(key); return getPublicKey(provider); },
  });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => time });
  const get = async (url: string) => (await api.inject(url)).json();
  const move = async (from: string, to: string) => {
    await scorer.handleEvent(half(from, to, 'from', time));
    return scorer.handleEvent(half(from, to, 'to', time));
  };
  return { db, scorer, kinds, asked, get, move, setTime: (t: number) => { time = t; } };
}

test('nothing moves until both keys have signed, in either order', async () => {
  for (const order of [['from', 'to'], ['to', 'from']] as const) {
    const s = setup();
    await s.scorer.handleEvent(reportEvent(keys.a));
    await s.scorer.handleEvent(half(A, B, order[0]));
    expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ points: 30, movedTo: null });
    await s.scorer.handleEvent(half(A, B, order[1]));
    expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ points: 0, movedTo: B, awards: [] });
    expect(await s.get(`/v1/reporters/${B}`)).toMatchObject({ points: 30, accepted: 1, movedTo: null, awards: [{ points: 30 }] });
  }
});

test('halves for different moves do not add up to one', async () => {
  const s = setup();
  await s.scorer.handleEvent(reportEvent(keys.a));
  await s.scorer.handleEvent(half(A, C, 'from'));
  await s.scorer.handleEvent(half(A, B, 'to'));
  expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ points: 30, movedTo: null });
});

test('a key moves only once, and the scorer key not at all', async () => {
  const s = setup();
  await s.move(A, B);
  expect(await s.move(A, C)).toBe('invalid');
  expect(await s.move(B, A)).toBe('invalid');
  const toScorer = finalizeEvent(buildMoveTemplate({ from: C, to: SCORER_PUBKEY, signedBy: 'from' }, NOW), keys.c);
  expect(await s.scorer.handleEvent(toScorer)).toBe('invalid');
});

test('unpaid winnings move, and are paid to the new key', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.c));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 60 }));
  await s.move(A, B);
  const [claim] = await s.get(`/v1/claims?pledger=${C}`);
  expect(claim.reporter).toBe(B);
  expect(await s.get(`/v1/claims?reporter=${A}`)).toEqual([]);
  await s.scorer.handleEvent(zapReceipt(provider, keys.c, claim));
  expect((await s.get(`/v1/claims?reporter=${B}`))[0].status).toBe('paid');
  expect(s.asked).toEqual([B]);
});

test('a payment made to the old key just before the move still counts', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.c));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 60 }));
  const [claim] = await s.get(`/v1/claims?pledger=${C}`);
  const receipt = zapReceipt(provider, keys.c, claim);
  await s.move(A, B);
  await s.scorer.handleEvent(receipt);
  expect((await s.get(`/v1/claims?pledger=${C}`))[0].status).toBe('paid');
  expect(s.asked).toEqual([A]);
});

test('pledges move: the new key can cancel them, owes what they cost, and cannot win them', async () => {
  const s = setup();
  const [first, second] = [pledgeEvent(keys.a), pledgeEvent(keys.a, { stationId: 'osm:node/2' })];
  for (const p of [first, second]) await s.scorer.handleEvent(p);
  await s.move(A, B);
  expect(await s.get(`/v1/pledges?pledger=${B}`)).toHaveLength(2);
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  expect(s.kinds).not.toContain(KIND_CLAIM);
  await s.scorer.handleEvent(finalizeEvent({ kind: 5, created_at: NOW + 60, content: '', tags: [['e', second.id]] }, keys.b));
  expect(await s.get(`/v1/pledges?pledger=${B}`)).toHaveLength(1);
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 61 }));
  expect(await s.get(`/v1/claims?pledger=${B}`)).toHaveLength(1);
});

test('a claim between two keys that turn out to be one person is dropped from both sides', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  await s.move(A, B);
  expect(await s.get(`/v1/claims?pledger=${B}`)).toEqual([]);
  s.setTime(NOW + 20 * 86_400);
  expect(await s.get(`/v1/pledgers/${B}`)).toMatchObject({ paid: 0, lapsed: 0 });
});

test('a replay gives the same totals, with the move at the same point among the reports', async () => {
  const s = setup();
  await s.scorer.handleEvent(reportEvent(keys.a));
  s.setTime(NOW + 10);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 10 })); // confirms A, before they were one person
  await s.move(A, B);
  s.setTime(NOW + 4000);
  await s.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 4000 })); // the old key, used again
  const again = setup(s.db);
  again.scorer.replay();
  expect(again.scorer.totals()).toEqual(s.scorer.totals());
  expect(again.scorer.totals().get(B)).toEqual({ points: 38, accepted: 3 });
  expect(again.scorer.currentKey(A)).toBe(B);
  expect(again.kinds).toEqual([]);
});
