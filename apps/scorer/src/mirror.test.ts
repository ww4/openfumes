import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Filter } from 'nostr-tools';
import { buildFacilitiesTemplate } from '@openfumes/protocol';
import { buildMoveTemplate, KIND_COPIED } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { WebSocketServer } from 'ws';
import { block } from './blocked.js';
import { openDb } from './db.js';
import { gather } from './gather.js';
import { Scorer } from './ingest.js';
import { Mirror } from './mirror.js';
import { context, keys, NOW, pledgeEvent, recorder, reportEvent, station } from './testing.js';

const DAY = 86_400;
const WEEK = 7 * DAY;
const scorerKey = generateSecretKey();
const SCORER = getPublicKey(scorerKey);
const servers: WebSocketServer[] = [];
afterEach(() => servers.splice(0).forEach((s) => { s.clients.forEach((c) => c.terminate()); s.close(); }));

/** A small relay. `answer` gives the reason to refuse an event, if there is one. */
async function relay(answer: (event: Event) => string | null = () => null) {
  const stored = new Map<string, Event>();
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  servers.push(server);
  await once(server, 'listening');
  server.on('connection', (ws) => ws.on('message', (data) => {
    const [type, first, ...filters] = JSON.parse(String(data)) as [string, unknown, ...Filter[]];
    if (type === 'EVENT') {
      const event = first as Event;
      const reason = answer(event);
      if (reason === null) stored.set(event.id, event);
      ws.send(JSON.stringify(['OK', event.id, reason === null, reason ?? '']));
    } else if (type === 'REQ') {
      for (const f of filters) {
        const found = [...stored.values()].filter((e) => (!f.ids || f.ids.includes(e.id)) && (!f.kinds || f.kinds.includes(e.kind)) && (!f.authors || f.authors.includes(e.pubkey)) &&
          (!f['#e'] || e.tags.some((t) => t[0] === 'e' && f['#e']!.includes(t[1]!))) &&
          (!f['#t'] || e.tags.some((t) => t[0] === 't' && f['#t']!.includes(t[1]!))) && e.created_at <= (f.until ?? Infinity));
        for (const event of found) ws.send(JSON.stringify(['EVENT', first, event]));
      }
      ws.send(JSON.stringify(['EOSE', first]));
    }
  }));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, stored };
}

function setup(relays: string[], { started = true } = {}) {
  const db = openDb(':memory:');
  let time = NOW;
  let paused = false;
  const now = () => time;
  const scorer = new Scorer({ db, ctx: context([station('osm:node/1'), station('osm:node/2')]), publish: recorder().publish, now });
  const make = () => new Mirror({ db, relays, now, sign: (t: EventTemplate) => finalizeEvent(t, scorerKey), paused: () => paused });
  let mirror = started ? make() : (null as unknown as Mirror);
  return {
    db, scorer, get mirror() { return mirror; }, start: () => { mirror = make(); },
    setTime: (t: number) => { time = t; }, pause: (p: boolean) => { paused = p; },
  };
}
const ids = (events: Map<string, Event> | Event[]) => [...events.values()].filter((e) => e.kind !== KIND_COPIED).map((e) => e.id).sort();

test('what people sent is copied a week after it arrived, once, with a signed list, and can be gathered again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [report, pledge] = [reportEvent(keys.a), pledgeEvent(keys.b)];
  await s.scorer.handleEvent(report);
  await s.scorer.handleEvent(pledge);
  await s.scorer.handleEvent(reportEvent(keys.c, { mills: 28_990 })); // no price in it was accepted
  await s.mirror.run();
  s.setTime(NOW + WEEK - 1);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.setTime(NOW + WEEK);
  expect(s.mirror.state()).toEqual([{ relay: r.url, copied: 0, refused: 0, waiting: 2, unlisted: 0 }]);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([report.id, pledge.id].sort());
  const [list] = [...r.stored.values()].filter((e) => e.kind === KIND_COPIED);
  expect(list).toMatchObject({ pubkey: SCORER });
  expect(list!.tags.filter((t) => t[0] === 'e').map((t) => t[1]).sort()).toEqual([report.id, pledge.id].sort());
  expect(s.mirror.state()).toEqual([{ relay: r.url, copied: 2, refused: 0, waiting: 0, unlisted: 0 }]);
  await s.mirror.run();
  expect(r.stored.size).toBe(3);

  // Sent straight to the relay with a made-up date, or by another app: the scorer does not vouch for it.
  const forged = reportEvent(keys.c, { at: NOW - DAY, mills: 1999 });
  const foreign = finalizeEvent({ kind: 3660, created_at: NOW, content: '', tags: [['sticker', '1'], ['t', 'openfumes']] }, keys.c);
  for (const e of [forged, foreign]) r.stored.set(e.id, e);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(ids(await gather(SCORER, [r.url, 'ws://127.0.0.1:1']))).toEqual([report.id, pledge.id].sort());
  expect(await gather(getPublicKey(keys.c), [r.url])).toEqual([]);
  await expect(gather(SCORER, ['ws://127.0.0.1:1'])).rejects.toThrow(/No relay answered/);
  log.mockRestore();
});

test('the week counts from when an event arrived, not from the date its author gave it', async () => {
  const r = await relay();
  const s = setup([r.url]);
  s.setTime(NOW + 30 * DAY); // back after a long time away
  await s.scorer.handleBacklog([reportEvent(keys.a)]);
  await s.mirror.run();
  expect(s.mirror.state()[0]).toMatchObject({ waiting: 0 });
  s.setTime(NOW + 37 * DAY);
  await s.mirror.run();
  expect(r.stored.size).toBe(2);
});

test('nothing that was here before copying was turned on goes out', async () => {
  const r = await relay();
  const s = setup([r.url], { started: false });
  await s.scorer.handleEvent(reportEvent(keys.a));
  s.start();
  const later = reportEvent(keys.b, { stationId: 'osm:node/2' });
  await s.scorer.handleEvent(later);
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([later.id]);
});

test('cancelled pledges, and the moves of blocked people, are not copied', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [kept, cancelled] = [pledgeEvent(keys.a), pledgeEvent(keys.a, { sats: 600 })];
  for (const e of [kept, cancelled]) await s.scorer.handleEvent(e);
  await s.scorer.handleEvent(finalizeEvent({ kind: 5, created_at: NOW, content: '', tags: [['e', cancelled.id]] }, keys.a));
  const [A, C] = [getPublicKey(keys.a), getPublicKey(keys.c)];
  const halves = [finalizeEvent(buildMoveTemplate({ from: C, to: A, signedBy: 'from' }, NOW), keys.c), finalizeEvent(buildMoveTemplate({ from: C, to: A, signedBy: 'to' }, NOW), keys.a)];
  for (const e of halves) await s.scorer.handleEvent(e);
  block(s.db, [C], []);
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([kept.id, halves[1]!.id].sort());
});

test('what was blocked in time is not copied, and nothing goes while copying is paused', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [bad, good] = [reportEvent(keys.a), reportEvent(keys.b)];
  for (const event of [bad, good]) await s.scorer.handleEvent(event);
  block(s.db, [bad.pubkey], []);
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  s.pause(true);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.pause(false);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([good.id]);
});

test('a relay that does not want an event is not asked again, and one that is busy is', async () => {
  const picky = await relay((e) => (e.kind === KIND_COPIED ? null : 'blocked: kind not allowed'));
  const noLists = await relay((e) => (e.kind === KIND_COPIED ? 'blocked: kind not allowed' : null));
  let busy = true;
  const limited = await relay(() => (busy ? 'rate-limited: slow down' : null));
  const s = setup([picky.url, limited.url, 'ws://127.0.0.1:1', noLists.url]);
  await s.scorer.handleEvent(reportEvent(keys.a));
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await s.mirror.run();
  expect(s.mirror.state().map(({ copied, refused, waiting, unlisted }) => [copied, refused, waiting, unlisted])).toEqual([[0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 1, 0], [1, 0, 0, 1]]);
  expect(picky.stored.size).toBe(0);
  busy = false;
  await s.mirror.run();
  expect(s.mirror.state()[1]).toMatchObject({ copied: 1, waiting: 0 });
  log.mockRestore();
});

test('a copy or a list that a relay has lost is sent again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const report = reportEvent(keys.a);
  await s.scorer.handleEvent(report);
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  await s.mirror.run();
  await s.mirror.check();
  expect(r.stored.size).toBe(2);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const [id, e] of r.stored) if (e.kind === KIND_COPIED) r.stored.delete(id);
  await s.mirror.check();
  await s.mirror.run();
  expect([...r.stored.values()].map((e) => e.kind).sort()).toEqual([3660, KIND_COPIED]);
  r.stored.clear();
  await s.mirror.check();
  expect(s.mirror.state()[0]).toMatchObject({ copied: 0, waiting: 1 });
  await s.mirror.run();
  expect(ids(await gather(SCORER, [r.url]))).toEqual([report.id]);
  log.mockRestore();
});

test('what stations have is copied, and events with the old numbers are not', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const answer = JSON.parse(JSON.stringify(finalizeEvent(buildFacilitiesTemplate({ stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, facilities: { def: true }, forOsm: false, createdAt: NOW }), keys.a))) as Event;
  expect(await s.scorer.handleEvent(answer)).toBe('processed');
  const { pubkey, created_at, tags } = reportEvent(keys.b);
  const old = finalizeEvent({ kind: 1573, created_at, content: '', tags }, keys.b);
  s.db.prepare('INSERT INTO reports (id, pubkey, created_at, json) VALUES (?, ?, ?, ?)').run(old.id, pubkey, created_at, JSON.stringify(old));
  s.db.prepare("INSERT INTO line_results (report_id, fuel, payment, accepted) VALUES (?, 'regular', 'credit', 1)").run(old.id);
  expect(old.kind).toBe(1573);
  await s.mirror.run();
  s.setTime(NOW + WEEK);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([answer.id]);
  expect(ids(await gather(SCORER, [r.url]))).toEqual([answer.id]);
});

