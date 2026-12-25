import { buildBountyListTemplate, KIND_CLAIM, parseClaim, type StationId } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, reference, reportEvent, station } from './testing.js';
import { validateZapReceipt } from './zapReceipt.js';

const DAY = 86_400;
const ourKey = generateSecretKey();
const [A, B] = [keys.a, keys.b].map(getPublicKey) as [string, string];

function listEvent(
  key: Uint8Array,
  opts: { at?: number; d?: string; stations?: StationId[]; capSats?: number; dailySats?: number; maxSats?: number; since?: number; scorer?: string } = {},
): Event {
  const at = opts.at ?? NOW;
  return finalizeEvent(buildBountyListTemplate({
    d: opts.d ?? 'commute', createdAt: at, scorer: opts.scorer ?? getPublicKey(ourKey), stations: opts.stations ?? ['osm:node/1', 'osm:node/2'],
    startSats: 21, dailySats: opts.dailySats ?? 10, maxSats: opts.maxSats ?? 210, afterS: 3 * DAY, capSats: opts.capSats ?? 5000, since: opts.since ?? at,
  }), key);
}

function setup() {
  const ctx = { ...context([station('osm:node/1'), station('osm:node/2')]), scorerPubkey: getPublicKey(ourKey) };
  let time = NOW;
  const published: Event[] = [];
  const db = openDb(':memory:');
  const scorer = new Scorer({ db, ctx, now: () => time, publish: async (t) => void published.push(finalizeEvent(t, ourKey)) });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => time });
  const get = async (url: string) => (await api.inject(url)).json();
  const post = async (url: string, payload: object) => (await api.inject({ method: 'POST', url, payload })).json();
  return {
    scorer, get, post, setTime: (t: number) => { time = t; },
    claims: () => published.filter((e) => e.kind === KIND_CLAIM).map((e) => { const c = parseClaim(e); if (!c.ok) throw new Error(c.error); return c.value; }),
    /** What lists offer at each station, as the map gets it */
    offered: async () => Object.fromEntries((await get('/v1/stations?bbox=-90,38,-89,39')).map((s: { id: string; autoSats?: number }) => [s.id, s.autoSats ?? 0])),
  };
}

test('a station without a price for days gets a reward that rises each day, and the first price wins it', async () => {
  const s = setup();
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW }));
  expect(await s.scorer.handleEvent(listEvent(keys.a))).toBe('processed');
  // Station 2 never had a price, so it has a reward at once. Station 1 had one just now.
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 21 });
  s.setTime(NOW + 10 * DAY);
  expect(await s.offered()).toEqual({ 'osm:node/1': 91, 'osm:node/2': 121 });

  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 10 * DAY }));
  const [claim] = s.claims();
  expect(claim).toMatchObject({ pledger: A, reporter: getPublicKey(keys.c), stationId: 'osm:node/1', sats: 91, list: `33669:${A}:commute` });
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 121 });
  const [view] = await s.get(`/v1/claims?pledger=${A}`);
  expect(view).toMatchObject({ id: claim!.id, list: `33669:${A}:commute`, sats: 91, status: 'unpaid', listMaxSats: 210 });

  // Won once for each time without a price
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 10 * DAY + 60, mills: 2799 }));
  expect(s.claims()).toHaveLength(1);
});

test("the owner's own report wins nothing", async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 60, stationId: 'osm:node/2' }));
  expect(s.claims()).toEqual([]);
});

test('a list pays no more than its cap in a month, and the map shows only what is left', async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { capSats: 30, dailySats: 0 }));
  expect(await s.offered()).toEqual({ 'osm:node/1': 21, 'osm:node/2': 21 });
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 9 });
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60, stationId: 'osm:node/2' }));
  expect(s.claims().map((c) => c.sats)).toEqual([21, 9]);
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 0 });
});

test('a newer list replaces the older one, and one with no stations is off', async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { at: NOW, stations: ['osm:node/1'] }));
  expect(await s.scorer.handleEvent(listEvent(keys.a, { at: NOW - 60, stations: ['osm:node/2'], since: NOW }))).toBe('invalid');
  expect(await s.offered()).toEqual({ 'osm:node/1': 21, 'osm:node/2': 0 });
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(listEvent(keys.a, { at: NOW + 60, stations: ['osm:node/2'], since: NOW }));
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 21 });
  await s.scorer.handleEvent(listEvent(keys.a, { at: NOW + 61, stations: [] }));
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 0 });
  // Lists of different people add up
  s.setTime(NOW + 62);
  await s.scorer.handleEvent(listEvent(keys.a, { at: NOW + 62, d: 'a' }));
  await s.scorer.handleEvent(listEvent(keys.c, { at: NOW + 62, d: 'a' }));
  expect(await s.offered()).toEqual({ 'osm:node/1': 42, 'osm:node/2': 42 });
});

test('the stations of a list can be asked for by id', async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { stations: ['osm:node/2'] }));
  const api = await s.post('/v1/stations/by-id', { ids: ['osm:node/2', 'osm:node/9', 'nonsense'] });
  expect(api.map((v: { id: string; autoSats?: number }) => [v.id, v.autoSats])).toEqual([['osm:node/2', 21]]);
});

test('a list outside the limits, or for another server, is ignored', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(listEvent(keys.a, { scorer: B }))).toBe('invalid');
  expect(await s.scorer.handleEvent(listEvent(keys.a, { maxSats: 5001 }))).toBe('invalid');
  expect(await s.scorer.handleEvent(listEvent(keys.a, { capSats: 0 }))).toBe('invalid');
  expect(await s.offered()).toEqual({ 'osm:node/1': 0, 'osm:node/2': 0 });
});

test('the rewards mode finds stations with automatic rewards after those with pledges', async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { stations: ['osm:node/2'] }));
  const bounties = await s.get('/v1/bounties');
  expect(bounties.map((b: { id: string; potSats: number; autoSats: number }) => [b.id, b.potSats, b.autoSats])).toEqual([['osm:node/2', 0, 21]]);
});

test("a reward from a list may be paid with more than it says, up to the reporter's wallet's least", () => {
  const provider = generateSecretKey();
  const claim = { id: 'c'.repeat(64), createdAt: NOW, pledgeId: 'd'.repeat(64), reportId: 'e'.repeat(64), pledger: A, reporter: B, stationId: 'osm:node/1' as const, sats: 21 };
  const receipt = (sats: number) => {
    const request = finalizeEvent({ kind: 9734, created_at: NOW, content: '', tags: [['relays', 'wss://r.example'], ['amount', String(sats * 1000)], ['p', B], ['e', claim.id]] }, keys.a);
    return finalizeEvent({ kind: 9735, created_at: NOW, content: '', tags: [['p', B], ['bolt11', BOLT11_100], ['description', JSON.stringify(request)]] }, provider);
  };
  expect(validateZapReceipt(receipt(100), { ...claim, list: `33669:${A}:x` }, getPublicKey(provider))).toBe(true);
  expect(validateZapReceipt(receipt(100), claim, getPublicKey(provider))).toBe(false);
});

/** An invoice for 100 sats, from the BOLT 11 examples (lnbc1u = 100 sats) */
const BOLT11_100 = 'lnbc1u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';

test("a reward that was paid rounded up counts against the list's month as what was paid", async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { capSats: 250 }));
  s.setTime(NOW + DAY);
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + DAY, stationId: 'osm:node/2' }));
  const [claim] = s.claims();
  const address = `33669:${A}:commute`;
  expect(s.scorer.bounties.spent(address, NOW + DAY, 210)).toBe(claim!.sats);
  // The reporter's wallet service took nothing under 210 sats, and the receipt says so.
  s.scorer.pledges.settleReceipt({ id: 'e'.repeat(64), created_at: NOW + DAY + 60 } as Event, claim!.id, true, 210);
  expect(s.scorer.bounties.spent(address, NOW + DAY, 210)).toBe(210);
  // 40 are left of the 250, so that is all the other station can still get.
  s.setTime(NOW + 20 * DAY);
  expect((await s.offered())['osm:node/1']).toBe(40);
});

test("a receipt cannot use up a list's month with more than the list pays at a station", async () => {
  const s = setup();
  await s.scorer.handleEvent(listEvent(keys.a, { capSats: 500 }));
  s.setTime(NOW + DAY);
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + DAY, stationId: 'osm:node/2' }));
  s.scorer.pledges.settleReceipt({ id: 'e'.repeat(64), created_at: NOW + DAY + 60 } as Event, s.claims()[0]!.id, true, 1_000_000);
  expect(s.scorer.bounties.spent(`33669:${A}:commute`, NOW + DAY, 210)).toBe(210);
  s.setTime(NOW + 20 * DAY);
  expect((await s.offered())['osm:node/1']).toBeGreaterThan(0);
});
