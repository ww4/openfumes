import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Filter } from 'nostr-tools';
import { buildFacilitiesTemplate } from '@openfumes/protocol';
import { finalizeEvent, type Event } from 'nostr-tools/pure';
import { WebSocketServer } from 'ws';
import { block } from './blocked.js';
import { openDb } from './db.js';
import { gather } from './gather.js';
import { Scorer } from './ingest.js';
import { Mirror } from './mirror.js';
import { context, keys, NOW, pledgeEvent, recorder, reportEvent, station } from './testing.js';

const DAY = 86_400;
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
        const found = [...stored.values()].filter((e) => (!f.ids || f.ids.includes(e.id)) && (!f.kinds || f.kinds.includes(e.kind)) &&
          (!f['#t'] || e.tags.some((t) => t[0] === 't' && f['#t']!.includes(t[1]!))) && e.created_at <= (f.until ?? Infinity));
        for (const event of found) ws.send(JSON.stringify(['EVENT', first, event]));
      }
      ws.send(JSON.stringify(['EOSE', first]));
    }
  }));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, stored };
}

function setup(relays: string[]) {
  const db = openDb(':memory:');
  let time = NOW;
  const now = () => time;
  const scorer = new Scorer({ db, ctx: context([station('osm:node/1'), station('osm:node/2')]), publish: recorder().publish, now });
  return { db, scorer, mirror: new Mirror(db, relays, now), setTime: (t: number) => { time = t; } };
}

test('what people sent is copied a day later, once, and can be gathered again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [report, pledge] = [reportEvent(keys.a), pledgeEvent(keys.b)];
  await s.scorer.handleEvent(report);
  await s.scorer.handleEvent(pledge);
  await s.scorer.handleEvent(reportEvent(keys.c, { mills: 28_990 })); // no price in it was accepted
  s.setTime(NOW + DAY - 1);
  await s.mirror.run();
  expect(r.stored.size).toBe(0);
  s.setTime(NOW + DAY);
  expect(s.mirror.state()).toEqual([{ relay: r.url, copied: 0, refused: 0, waiting: 2 }]);
  await s.mirror.run();
  expect([...r.stored.keys()].sort()).toEqual([report.id, pledge.id].sort());
  expect(s.mirror.state()).toEqual([{ relay: r.url, copied: 2, refused: 0, waiting: 0 }]);

  // Another app's event of the same kind is not ours, even with our topic.
  const foreign = finalizeEvent({ kind: 1573, created_at: NOW, content: '', tags: [['sticker', '1'], ['t', 'openfumes']] }, keys.c);
  r.stored.set(foreign.id, foreign);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await gather([r.url, 'ws://127.0.0.1:1'])).map((e) => e.id).sort()).toEqual([report.id, pledge.id].sort());
  await expect(gather(['ws://127.0.0.1:1'])).rejects.toThrow(/No relay answered/);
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
  s.setTime(NOW + DAY);
  await s.mirror.run();
  expect([...r.stored.keys()]).toEqual([answer.id]);
  expect((await gather([r.url])).map((e) => e.id)).toEqual([answer.id]);
});

test('what was blocked in time is not copied', async () => {
  const r = await relay();
  const s = setup([r.url]);
  const [bad, good] = [reportEvent(keys.a), reportEvent(keys.b)];
  for (const event of [bad, good]) await s.scorer.handleEvent(event);
  block(s.db, [bad.pubkey], []);
  s.setTime(NOW + DAY);
  expect(s.mirror.state()[0]).toMatchObject({ waiting: 1 });
  await s.mirror.run();
  expect([...r.stored.keys()]).toEqual([good.id]);
});

test('a relay that does not want an event is not asked again, and one that is busy is', async () => {
  const picky = await relay(() => 'blocked: kind not allowed');
  let busy = true;
  const limited = await relay(() => (busy ? 'rate-limited: slow down' : null));
  const s = setup([picky.url, limited.url, 'ws://127.0.0.1:1']);
  await s.scorer.handleEvent(reportEvent(keys.a));
  s.setTime(NOW + DAY);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await s.mirror.run();
  expect(s.mirror.state().map(({ copied, refused, waiting }) => [copied, refused, waiting])).toEqual([[0, 1, 0], [0, 0, 1], [0, 0, 1]]);
  busy = false;
  await s.mirror.run();
  expect(s.mirror.state()[1]).toMatchObject({ copied: 1, waiting: 0 });
  log.mockRestore();
});

test('a copy that a relay has lost is sent again', async () => {
  const r = await relay();
  const s = setup([r.url]);
  await s.scorer.handleEvent(reportEvent(keys.a));
  s.setTime(NOW + DAY);
  await s.mirror.run();
  await s.mirror.check();
  expect(s.mirror.state()[0]).toMatchObject({ copied: 1 });
  r.stored.clear();
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await s.mirror.check();
  expect(s.mirror.state()[0]).toMatchObject({ copied: 0, waiting: 1 });
  await s.mirror.run();
  expect(r.stored.size).toBe(1);
  log.mockRestore();
});
