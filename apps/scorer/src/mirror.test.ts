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
const SOON = 600;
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
      if (reason === null) {
        // A newer addressable event takes the place of the one with the same kind, author and d tag.
        const d = (e: Event) => e.tags.find((t) => t[0] === 'd')?.[1];
        const older = event.kind >= 30000 && event.kind < 40000 ? [...stored.values()].find((e) => e.kind === event.kind && e.pubkey === event.pubkey && d(e) === d(event)) : undefined;
        if (older && older.created_at >= event.created_at) return ws.send(JSON.stringify(['OK', event.id, false, 'duplicate: have a newer one']));
        if (older) stored.delete(older.id);
        stored.set(event.id, event);
      }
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

function setup(relays: string[], { started = true, established = [keys.a, keys.b].map(getPublicKey) } = {}) {
  const db = openDb(':memory:');
  let time = NOW;
  let paused = false;
  const now = () => time;
  const scorer = new Scorer({ db, ctx: context([station('osm:node/1'), station('osm:node/2')]), publish: recorder().publish, now });
  const make = () => new Mirror({ db, relays, now, sign: (t: EventTemplate) => finalizeEvent(t, scorerKey), paused: () => paused, isEstablished: (k) => established.includes(k) });
  let mirror = started ? make() : (null as unknown as Mirror);
  return {
    db, scorer, get mirror() { return mirror; }, start: () => { mirror = make(); },
    setTime: (t: number) => { time = t; }, pause: (p: boolean) => { paused = p; },
  };
}
const ids = (events: Map<string, Event> | Event[]) => [...events.values()].filter((e) => e.kind !== KIND_COPIED).map((e) => e.id).sort();
const listed = (stored: Map<string, Event>) => [...stored.values()].filter((e) => e.kind === KIND_COPIED).flatMap((e) => e.tags.filter((t) => t[0] === 'e').map((t) => t[1])).sort();

test('what people with a history send is copied ten minutes after it arrived, once, with a signed list, and can be gathered again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [report, pledge] = [reportEvent(keys.a), pledgeEvent(keys.b)];
  await s.scorer.handleEvent(report);
  await s.scorer.handleEvent(pledge);
  await s.scorer.handleEvent(reportEvent(keys.b, { mills: 28_990, stationId: 'osm:node/2' })); // no price in it was accepted
  await s.mirror.run();
  s.setTime(NOW + SOON - 1);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.setTime(NOW + SOON);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([report.id, pledge.id].sort());
  const [list] = [...r.stored.values()].filter((e) => e.kind === KIND_COPIED);
  expect(list).toMatchObject({ pubkey: SCORER, tags: expect.arrayContaining([['d', expect.stringMatching(/^\d{4}-\d\d-\d\d:0$/)], ['t', 'openfumes']]) });
  expect(listed(r.stored)).toEqual([report.id, pledge.id].sort());
  expect(s.mirror.state()).toEqual([{ relay: r.url, copied: 2, refused: 0, waiting: 0, listsWaiting: 0 }]);
  await s.mirror.run();
  expect(r.stored.size).toBe(3);

  // Sent straight to the relay with a made-up date, or by another app: the scorer does not vouch for it.
  const forged = reportEvent(keys.c, { at: NOW - DAY, mills: 1999 });
  const foreign = finalizeEvent({ kind: 3660, created_at: NOW, content: '', tags: [['sticker', '1'], ['t', 'openfumes']] }, keys.c);
  for (const e of [forged, foreign]) r.stored.set(e.id, e);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(gather(SCORER, [r.url, 'ws://127.0.0.1:1'])).rejects.toThrow(/Not every relay answered/);
  expect(ids(await gather(SCORER, [r.url, 'ws://127.0.0.1:1'], { allRelays: false }))).toEqual([report.id, pledge.id].sort());
  expect(await gather(getPublicKey(keys.c), [r.url])).toEqual([]);
  await expect(gather(SCORER, ['ws://127.0.0.1:1'])).rejects.toThrow(/No relay answered/);
  log.mockRestore();
});

test('a new key waits a day, counted from when its event arrived', async () => {
  const r = await relay();
  const s = setup([r.url]);
  s.setTime(NOW + 30 * DAY); // back after a long time away, with an old report from someone new
  await s.scorer.handleBacklog([reportEvent(keys.c)]);
  await s.mirror.run();
  s.setTime(NOW + 31 * DAY - 1);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.setTime(NOW + 31 * DAY);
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
  s.setTime(NOW + DAY);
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
  s.setTime(NOW + DAY);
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
  s.setTime(NOW + SOON);
  s.pause(true);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.pause(false);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([good.id]);
});

test('blocking someone after they were copied takes them out of the lists, so a rebuild leaves them out', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [bad, good] = [reportEvent(keys.a), reportEvent(keys.b, { stationId: 'osm:node/2' })];
  for (const event of [bad, good]) await s.scorer.handleEvent(event);
  await s.mirror.run();
  s.setTime(NOW + SOON);
  await s.mirror.run();
  expect(listed(r.stored)).toEqual([bad.id, good.id].sort());
  block(s.db, [bad.pubkey], []);
  s.setTime(NOW + SOON + 1); // a replacement has a later time even in the same second as the list it replaces
  await s.mirror.run();
  expect(listed(r.stored)).toEqual([good.id]);
  expect(s.mirror.state()[0]).toMatchObject({ listsWaiting: 0 });
  expect(ids(r.stored)).toEqual([bad.id, good.id].sort()); // only its author could delete it there
  expect(ids(await gather(SCORER, [r.url]))).toEqual([good.id]);
});

test('a list whose only event was cancelled after copying is published again, empty', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const pledge = pledgeEvent(keys.a);
  await s.scorer.handleEvent(pledge);
  await s.mirror.run();
  s.setTime(NOW + SOON);
  await s.mirror.run();
  expect(listed(r.stored)).toEqual([pledge.id]);
  await s.scorer.handleEvent(finalizeEvent({ kind: 5, created_at: NOW + SOON, content: '', tags: [['e', pledge.id]] }, keys.a));
  s.setTime(NOW + SOON + 1);
  await s.mirror.run();
  expect(listed(r.stored)).toEqual([]);
  expect(await gather(SCORER, [r.url])).toEqual([]);
});

test('a relay that does not want an event is not asked again, and one that is busy is', async () => {
  const picky = await relay((e) => (e.kind === KIND_COPIED ? null : 'blocked: kind not allowed'));
  const noLists = await relay((e) => (e.kind === KIND_COPIED ? 'blocked: kind not allowed' : null));
  let busy = true;
  const limited = await relay(() => (busy ? 'rate-limited: slow down' : null));
  const s = setup([picky.url, limited.url, 'ws://127.0.0.1:1', noLists.url]);
  await s.scorer.handleEvent(reportEvent(keys.a));
  await s.mirror.run();
  s.setTime(NOW + SOON);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await s.mirror.run();
  expect(s.mirror.state().map(({ copied, refused, waiting, listsWaiting }) => [copied, refused, waiting, listsWaiting])).toEqual([[0, 1, 0, 0], [0, 0, 1, 1], [0, 0, 1, 1], [1, 0, 0, 1]]);
  busy = false;
  await s.mirror.run();
  expect(s.mirror.state()[1]).toMatchObject({ copied: 1, waiting: 0, listsWaiting: 0 });
  log.mockRestore();
});

test('a copy or a list that a relay has lost is sent again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const report = reportEvent(keys.a);
  await s.scorer.handleEvent(report);
  await s.mirror.run();
  s.setTime(NOW + SOON);
  await s.mirror.run();
  await s.mirror.check();
  expect(r.stored.size).toBe(2);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const [id, e] of r.stored) if (e.kind === KIND_COPIED) r.stored.delete(id);
  await s.mirror.check();
  await s.mirror.run();
  expect([...r.stored.values()].map((e) => e.kind).sort((x, y) => x - y)).toEqual([3660, KIND_COPIED]);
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
  s.setTime(NOW + SOON);
  await s.mirror.run();
  expect(ids(r.stored)).toEqual([answer.id]);
  expect(ids(await gather(SCORER, [r.url]))).toEqual([answer.id]);
});

