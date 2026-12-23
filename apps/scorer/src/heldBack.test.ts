import { buildBountyListTemplate, KIND_CLAIM, KIND_POINTS, type StationId } from '@openfumes/protocol';
import { V3_FROM } from '@openfumes/scoring';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { block } from './blocked.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, pledgeEvent, recorder, reference, reportEvent, SCORER_PUBKEY, station } from './testing.js';

const DAY = 86_400;
const T = V3_FROM + 10 * DAY;
const id = (n: number) => `osm:node/${n}` as StationId;
const [A, B] = [keys.a, keys.b].map(getPublicKey) as [string, string];
const STATIONS = Array.from({ length: 130 }, (_, i) => station(id(i + 1), 38.5 + i * 0.0005));

function setup(start = T, db = openDb(':memory:'), blocked: string[] = []) {
  const ctx = context(STATIONS);
  const out = recorder();
  let time = start;
  const scorer = new Scorer({ db, ctx, publish: out.publish, now: () => time });
  block(db, blocked, []);
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => time });
  return {
    db, scorer, published: out.published,
    get: async (url: string) => (await api.inject(url)).json(),
    send: async (event: Event) => { time = event.created_at; return scorer.handleEvent(event); },
    setTime: (t: number) => { time = t; },
    ofKind: (kind: number) => out.published.filter((e) => e.kind === kind),
  };
}
type Server = ReturnType<typeof setup>;
/** Report at 100 stations, so that the next one is too many */
async function fillUp(s: Server, key: Uint8Array, at: number) {
  for (let i = 0; i < 100; i++) await s.send(reportEvent(key, { stationId: id(i + 1), at: at + i }));
}
const list = (key: Uint8Array, at: number, stations: StationId[]) =>
  finalizeEvent(buildBountyListTemplate({ d: 'commute', createdAt: at, scorer: SCORER_PUBKEY, stations, startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * DAY, capSats: 5000, since: at }), key);
const TARGET = id(120);
const autoSats = async (s: Server) => ((await s.get('/v1/bounties')) as { id: string; autoSats?: number }[]).find((b) => b.id === TARGET)?.autoSats ?? 0;

test('a pledge stays open for the next driver, who wins it', async () => {
  const s = setup();
  await s.send(pledgeEvent(keys.c, { stationId: TARGET, at: T, sats: 500 }));
  await fillUp(s, keys.a, T + 10);
  await s.send(reportEvent(keys.a, { stationId: TARGET, at: T + 200 }));
  expect(s.scorer.station(TARGET)?.prices).toMatchObject([{ mills: 2899, reporter: A }]);
  expect(s.ofKind(KIND_CLAIM)).toEqual([]);
  expect(s.scorer.pledges.openAt(TARGET, T + 200)).toHaveLength(1);
  await s.send(reportEvent(keys.b, { stationId: TARGET, at: T + 300 }));
  expect(await s.get(`/v1/claims?reporter=${B}`)).toMatchObject([{ sats: 500, stationId: TARGET }]);
  expect(await s.get(`/v1/claims?reporter=${A}`)).toEqual([]);
});

test('a watch list reward goes on rising as if the report had not come, and the next driver wins it once', async () => {
  const s = setup();
  await s.send(reportEvent(keys.b, { stationId: TARGET, at: T - 5 * DAY }));
  await s.send(list(keys.c, T - 5 * DAY + 10, [TARGET]));
  await fillUp(s, keys.a, T);
  expect(await autoSats(s)).toBe(41);
  await s.send(reportEvent(keys.a, { stationId: TARGET, at: T + 200, mills: 2799 }));
  expect(s.scorer.station(TARGET)?.prices[0]?.mills).toBe(2799);
  expect(await autoSats(s)).toBe(41);
  s.setTime(T + DAY + 200);
  expect(await autoSats(s)).toBe(51);

  // The same after a restart
  const again = setup(T + DAY + 200, s.db);
  expect(await autoSats(again)).toBe(51);
  await again.send(reportEvent(keys.b, { stationId: TARGET, at: T + DAY + 300, mills: 2799 }));
  expect(await again.get(`/v1/claims?reporter=${B}`)).toMatchObject([{ sats: 51, stationId: TARGET }]);
  expect(await autoSats(again)).toBe(0);
  await again.send(reportEvent(keys.b, { stationId: TARGET, at: T + DAY + 4000 }));
  expect(again.ofKind(KIND_CLAIM)).toHaveLength(1);
});

test('a reward won with a price seen before the one held back is not offered again', async () => {
  const s = setup();
  await s.send(list(keys.c, T - DAY, [TARGET]));
  await fillUp(s, keys.a, T);
  await s.send(reportEvent(keys.a, { stationId: TARGET, at: T + 5000 }));
  const seenEarlier = { ...reportEvent(keys.b, { stationId: TARGET, at: T + 6000 }) };
  const event = finalizeEvent({ kind: seenEarlier.kind, content: '', created_at: T + 6000, tags: seenEarlier.tags.map((t) => (t[0] === 'observed_at' ? ['observed_at', String(T + 1000)] : t)) }, keys.b);
  await s.send(event);
  expect(s.ofKind(KIND_CLAIM)).toHaveLength(1);
  expect(await autoSats(s)).toBe(0);
});

test('someone at 100 stations is told so by the server until the first is a day old, and nobody else', async () => {
  const s = setup();
  await fillUp(s, keys.a, T);
  expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ atLimit: true, points: 3000 });
  expect(await s.get(`/v1/reporters/${B}`)).not.toHaveProperty('atLimit');
  s.setTime(T + DAY);
  expect(await s.get(`/v1/reporters/${A}`)).not.toHaveProperty('atLimit');
});

test('what was given before v3 is the same, with the same ids, when it is scored again', async () => {
  const s = setup();
  const before = V3_FROM - 1000;
  const events: Event[] = [pledgeEvent(keys.c, { stationId: TARGET, at: before, sats: 500 })];
  for (let i = 0; i < 119; i++) events.push(reportEvent(keys.a, { stationId: id(i + 1), at: before + 1 + i }));
  events.push(reportEvent(keys.a, { stationId: TARGET, at: before + 150 }), reportEvent(keys.a, { stationId: id(121), at: V3_FROM }));
  for (const e of events) await s.send(e);
  expect(s.scorer.totals().get(A)).toEqual({ points: 3600, accepted: 121 });
  const signed = (server: Server) => server.published.filter((e) => e.kind === KIND_POINTS || e.kind === KIND_CLAIM);
  expect(signed(s)).toHaveLength(121);
  expect(signed(s).every((e) => e.tags.some((t) => t[0] === 'rules' && t[1] === 'v2'))).toBe(true);

  // From the scorer's own database, and with none from what is on the relay
  expect(setup(T, s.db).scorer.totals().get(A)).toEqual({ points: 3600, accepted: 121 });
  const rebuilt = setup(T + 40 * DAY);
  await rebuilt.scorer.handleBacklog(events);
  expect(rebuilt.scorer.totals().get(A)).toEqual({ points: 3600, accepted: 121 });
  expect(signed(rebuilt)).toEqual(signed(s));
  await rebuilt.send(reportEvent(keys.b, { stationId: id(122), at: T + 40 * DAY }));
  expect(signed(rebuilt).at(-1)!.tags).toContainEqual(['rules', 'v3']);
});

test('prices that earned nothing are taken back too when their author is blocked', async () => {
  const s = setup();
  await fillUp(s, keys.a, T);
  await s.send(reportEvent(keys.a, { stationId: TARGET, at: T + 200 }));
  const after = setup(T + 300, s.db, [A]);
  expect(await after.scorer.republishBlocked()).toBe(true);
  expect(after.published).toHaveLength(101);
  expect(after.published.some((e) => e.tags.some((t) => t[0] === 'd' && t[1] === 'osm:node:120') && !e.tags.some((t) => t[0] === 'price'))).toBe(true);
});
