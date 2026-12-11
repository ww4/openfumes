// @vitest-environment node
import { parseReport } from '@openfumes/protocol';
import { PASSES_PER_PERIOD } from '@openfumes/scoring';
import { get } from 'idb-keyval';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from '../../../scorer/src/api.js';
import { openDb } from '../../../scorer/src/db.js';
import { Scorer } from '../../../scorer/src/ingest.js';
import { context, keys, noRouter, NOW, pledgeEvent, recorder, reference, reportEvent, station } from '../../../scorer/src/testing.js';
import { ApiError } from '../api/client.js';
import type { Identity } from '../identity/identity.js';
import { enqueue, flush, pending } from '../outbox/outbox.js';
import { countPasses, getPasses, stockUp, takePass } from './passes.js';

// The app's side against the real scorer and its API.

vi.hoisted(() => {
  Object.assign(globalThis, { location: { origin: 'https://fumes.example', protocol: 'https:', host: 'fumes.example' } });
});

const DAY = 86_400;
const person = (key: Uint8Array): Identity => ({ pubkey: getPublicKey(key), source: 'local', fresh: true, sign: async (t) => finalizeEvent(t, key) });
const me = person(keys.a);
const other = person(keys.b);

function setup() {
  const db = openDb(':memory:');
  const ctx = context([station('osm:node/1'), station('osm:node/2')]);
  let time = NOW;
  const now = () => time;
  const { published, publish } = recorder();
  const scorer = new Scorer({ db, ctx, now, publish });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now });
  const bodies: { blinded: string[]; auth: Event }[] = [];
  let lose = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const res = await api.inject({ url, method: (init.method ?? 'GET') as 'GET', headers: { 'content-type': 'application/json' }, ...(init.body ? { payload: init.body as string } : {}) });
    if (init.body) bodies.push(JSON.parse(init.body as string));
    if (lose && init.body) throw new TypeError('network');
    return new Response(res.body, { status: res.statusCode });
  });
  const setTime = (t: number) => { time = t; };
  /** Report by name on this many days, the last of them today. */
  const standing = async (key = keys.a, days = 3) => {
    const end = time;
    for (let i = days - 1; i >= 0; i--) {
      setTime(end - i * DAY);
      await scorer.handleEvent(reportEvent(key, { at: time, stationId: 'osm:node/2' }));
    }
  };
  const report = async (mills = 2899) => {
    await enqueue({ localId: crypto.randomUUID(), stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, observedAt: time, prices: [{ fuel: 'regular', mills, payment: 'credit' }], anonymous: true });
    const sent: { event: Event; apart: boolean; outcome: string }[] = [];
    const result = await flush(me, async (event, apart) => {
      const arrived = JSON.parse(JSON.stringify(event)) as Event;
      sent.push({ event: arrived, apart, outcome: await scorer.handleEvent(arrived) });
      return true;
    }, now);
    return { ...result, sent };
  };
  return { db, scorer, now, setTime, standing, report, bodies, published, loseAnswers: (on: boolean) => { lose = on; } };
}

test('passes are for people who reported on enough days, under any of their keys', async () => {
  const { standing, now } = setup();
  await expect(getPasses(me, now)).rejects.toThrow('You have 0');
  await standing(keys.a, 2);
  await expect(getPasses(me, now)).rejects.toThrow('You have 2');
  await standing(keys.b);
  await getPasses(other, now);
  expect(await countPasses(now())).toBe(PASSES_PER_PERIOD);
});

test('an anonymous report is taken, and nothing in it or in the request leads to the person', async () => {
  const { standing, report, now, bodies, db, published } = setup();
  await standing();
  await getPasses(me, now);
  published.length = 0;
  const { sent, left } = await report();
  expect(left).toBe(0);
  expect(sent).toMatchObject([{ outcome: 'processed', apart: true }]);
  const { event } = sent[0]!;
  expect(event.pubkey).not.toBe(me.pubkey);
  expect(JSON.stringify(event)).not.toContain(me.pubkey);
  const parsed = parseReport(event);
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.value.observedAt % 60).toBe(0);
  // What the server saw when it signed has nothing in common with what it sees now.
  const seen = JSON.stringify(bodies) + JSON.stringify(db.prepare('SELECT * FROM pass_requests').all());
  for (const part of [event.pubkey, parsed.value.pass!.signature, parsed.value.pass!.salt]) expect(seen).not.toContain(part);
  // The price is published, and no points.
  expect(published.map((t) => t.kind)).toEqual([31573]);
  expect(await countPasses(now())).toBe(PASSES_PER_PERIOD - 1);
});

test('two reports have nothing in common but the month', async () => {
  const { standing, report, now } = setup();
  await standing();
  await getPasses(me, now);
  const [a, b] = [(await report()).sent[0]!.event, (await report(2999)).sent[0]!.event];
  expect(a.pubkey).not.toBe(b.pubkey);
  const [passA, passB] = [a, b].map((e) => e.tags.find((t) => t[0] === 'pass')!) as [string[], string[]];
  expect(passA[1]).toBe(passB[1]);
  expect(passA.slice(2).some((v) => passB.includes(v))).toBe(false);
});

test('a pass is refused for another key, when changed, when used again and when made up', async () => {
  const { standing, now, scorer } = setup();
  await standing();
  await getPasses(me, now);
  const spare = (await takePass(now()))!;
  const { buildReportTemplate } = await import('@openfumes/protocol');
  const send = (key: Uint8Array, pass = spare.pass, mills = 2899) => scorer.handleEvent(JSON.parse(JSON.stringify(finalizeEvent(
    buildReportTemplate({ stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, observedAt: now(), createdAt: now(), prices: [{ fuel: 'regular', mills, payment: 'credit' }], pass }), key,
  ))));
  expect(await send(generateSecretKey())).toBe('invalid');
  expect(await send(spare.secretKey, { ...spare.pass, salt: '0'.repeat(64) })).toBe('invalid');
  expect(await send(spare.secretKey, { ...spare.pass, keyId: '0'.repeat(16) })).toBe('invalid');
  expect(await send(spare.secretKey, { ...spare.pass, signature: 'A'.repeat(342) })).toBe('invalid');
  expect(await send(spare.secretKey)).toBe('processed');
  expect(scorer.station('osm:node/1')!.prices[0]!.mills).toBe(2899);
  await send(spare.secretKey, spare.pass, 2999);
  expect(scorer.station('osm:node/1')!.prices[0]!.mills).toBe(2899);
});

test('ten a week, and an answer that got lost costs nothing', async () => {
  const { standing, now, setTime, loseAnswers } = setup();
  await standing();
  loseAnswers(true);
  await expect(getPasses(me, now)).rejects.toThrow('network');
  expect(await countPasses(now())).toBe(0);
  loseAnswers(false);
  await getPasses(me, now);
  expect(await countPasses(now())).toBe(10);
  await expect(getPasses(me, now)).rejects.toBeInstanceOf(ApiError);
  setTime(now() + 7 * DAY);
  await getPasses(me, now);
  expect(await countPasses(now())).toBe(20);
});

test('a request someone else signed, or for other passes, is refused', async () => {
  const { standing, now, bodies } = setup();
  await standing();
  await getPasses(me, now);
  const [{ auth, blinded }] = bodies as [(typeof bodies)[0]];
  const ask = async (body: object) => (await fetch('/v1/passes', { method: 'POST', body: JSON.stringify(body) })).status;
  const keyId = (await (await fetch('/v1/passes')).json() as { keys: { id: string }[] }).keys[0]!.id;
  expect(await ask({ auth, keyId, blinded })).toBe(200); // the same again
  expect(await ask({ auth, keyId, blinded: blinded.slice(1) })).toBe(400);
  expect(await ask({ auth: { ...auth, pubkey: other.pubkey }, keyId, blinded })).toBe(400);
  expect(await ask({ auth: { ...auth, created_at: auth.created_at - 3600 }, keyId, blinded })).toBe(400);
});

test('passes run out at the end of the next month, and everyone has the same key until then', async () => {
  const { standing, now, setTime, report } = setup();
  await standing();
  await standing(keys.b);
  await getPasses(me, now);
  await getPasses(other, now);
  expect(new Set((await get<{ pass: { keyId: string } }[]>('passes'))!.map((p) => p.pass.keyId)).size).toBe(1);
  setTime(now() + 62 * DAY);
  expect(await countPasses(now())).toBe(0);
  expect((await report()).sent).toEqual([]);
});

test('without a pass an anonymous report waits, and is never sent under the person\'s key', async () => {
  const { report } = setup();
  expect(await report()).toEqual({ sent: [], left: 1 });
  expect(await pending()).toHaveLength(1);
});

test('a report that did not go out gives its pass back', async () => {
  const { standing, now } = setup();
  await standing();
  await getPasses(me, now);
  await enqueue({ localId: 'x', stationId: 'osm:node/1', lat: 38.5, lon: -89.8, observedAt: now(), prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }], anonymous: true });
  expect(await flush(me, async () => false, now)).toEqual({ sent: 0, left: 1 });
  expect(await countPasses(now())).toBe(10);
});

test('an anonymous report wins no pledge, is on no list of people, and survives a restart', async () => {
  const { standing, now, report, scorer, db } = setup();
  await standing();
  await getPasses(me, now);
  await scorer.handleEvent(pledgeEvent(keys.b, { at: now() - 10 }));
  const { sent } = await report();
  expect(scorer.pledges.openAt('osm:node/1', now())).toHaveLength(1);
  expect(scorer.totals().has(sent[0]!.event.pubkey)).toBe(false);
  const before = scorer.station('osm:node/1');
  scorer.replay();
  expect(scorer.station('osm:node/1')).toEqual(before);
  expect(db.prepare('SELECT count(*) FROM reports WHERE anonymous = 1').pluck().get()).toBe(1);
});

test('people who can have passes get them before they ask, and others are left alone', async () => {
  const { standing, now, bodies } = setup();
  await stockUp(me, now);
  expect(bodies).toEqual([]);
  await standing();
  await stockUp({ ...me, source: 'nip07' }, now);
  expect(await countPasses(now())).toBe(0);
  // Two at once, as when the app is open in two tabs
  await Promise.all([stockUp(me, now), stockUp(me, now)]);
  const stock = (await get<{ pass: { signature: string } }[]>('passes'))!;
  expect(stock).toHaveLength(10);
  expect(new Set(stock.map((p) => p.pass.signature)).size).toBe(10);
});
