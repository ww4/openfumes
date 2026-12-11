import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMoveTemplate, buildStationNameTemplate, KIND_STATION_PRICE, parseStationPrice, UNNAMED } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { block, loadBlocked } from './blocked.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, pledgeEvent, recorder, reference, reportEvent, station } from './testing.js';

const [A, B, C] = [keys.a, keys.b, keys.c].map(getPublicKey) as [string, string, string];
const BLANK = { ...station('osm:node/2'), name: UNNAMED };

/** A server that starts on a database with some entries blocked. */
function start(db: Db, blocked: string[] = []) {
  const ctx = context([station('osm:node/1'), BLANK]);
  const out = recorder();
  const scorer = new Scorer({ db, ctx, publish: out.publish, now: () => NOW });
  block(db, blocked, scorer.moves.all());
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  return { scorer, published: out.published, get: async (url: string) => (await api.inject(url)).json(), text: async (url: string) => (await api.inject(url)).body };
}
const nameEvent = (key: Uint8Array, name: string) =>
  finalizeEvent(buildStationNameTemplate({ stationId: BLANK.id, lat: BLANK.lat, lon: BLANK.lon, name, evidence: { from: 'sign' }, createdAt: NOW }), key);

test('what a blocked person reported stops counting, and comes back when they are unblocked', async () => {
  const db = openDb(':memory:');
  const before = start(db);
  await before.scorer.handleEvent(reportEvent(keys.b, { at: NOW - 60 }));
  await before.scorer.handleEvent(reportEvent(keys.a, { mills: 2599 }));
  expect(before.scorer.station('osm:node/1')?.prices[0]?.mills).toBe(2599);

  const blocked = start(db, [A]);
  expect(blocked.scorer.station('osm:node/1')?.prices[0]?.mills).toBe(2899);
  expect(blocked.scorer.totals().get(A)).toBeUndefined();
  expect(await blocked.text('/v1/export/reports.ndjson')).not.toContain(A);
  expect(await blocked.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 1 }))).toBe('blocked');
  expect(blocked.scorer.problems.skipped).toBe(0);
  expect(await blocked.get(`/v1/reporters/${A}`)).toMatchObject({ points: 0, awards: [] });
  await blocked.scorer.republishBlocked();
  expect(blocked.published.map((e) => [e.kind, e.tags.find((t) => t[0] === 'price')?.[2]])).toEqual([[KIND_STATION_PRICE, '2.899']]);

  expect(start(db).scorer.station('osm:node/1')?.prices[0]?.mills).toBe(2599);
});

test('a station with no price left is published without any, once a relay takes it', async () => {
  const db = openDb(':memory:');
  await start(db).scorer.handleEvent(reportEvent(keys.a));
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const published: EventTemplate[] = [];
  let up = false;
  const scorer = new Scorer({ db, ctx: context([station('osm:node/1')]), now: () => NOW, publish: async (t) => { if (!up) throw new Error('down'); published.push(t); } });
  block(db, [A], []);
  scorer.replay();
  expect(await scorer.republishBlocked()).toBe(false);
  up = true;
  expect(await scorer.republishBlocked()).toBe(true);
  expect(published).toHaveLength(1);
  expect(parseStationPrice(finalizeEvent(published[0]!, keys.c))).toMatchObject({ ok: true, value: { stationId: 'osm:node/1', prices: [], pumps: [] } });
  expect(await scorer.republishBlocked()).toBe(true);
  expect(published).toHaveLength(1);
  log.mockRestore();
});

test('one bad name can be removed without blocking who gave it', async () => {
  const db = openDb(':memory:');
  const { scorer } = start(db);
  const bad = nameEvent(keys.a, 'Rude Words');
  await scorer.handleEvent(bad);
  expect(scorer.naming(BLANK.id).name).toBe('Rude Words');
  const after = start(db, [bad.id]).scorer;
  expect(after.naming(BLANK.id).name).toBeNull();
  expect(after.names.all()).toEqual([]);
  expect(await after.handleEvent(bad)).toBe('blocked');
  expect(await after.handleEvent(nameEvent(keys.a, 'Corner Market'))).toBe('processed');
});

test('a blocked person has no pledges, and nobody owes them', async () => {
  const db = openDb(':memory:');
  const { scorer } = start(db);
  await scorer.handleEvent(pledgeEvent(keys.c, { at: NOW - 100 }));
  await scorer.handleEvent(reportEvent(keys.a, { at: NOW - 50 }));
  await scorer.handleEvent(pledgeEvent(keys.a, { at: NOW - 40, fuel: 'diesel' }));
  const blocked = start(db, [A]);
  expect(await blocked.get(`/v1/claims?pledger=${C}`)).toEqual([]);
  expect(await blocked.get('/v1/pledges?station=osm:node/1')).toEqual([]);
  expect(blocked.scorer.pledges.pots(NOW).size).toBe(0);
  expect(blocked.scorer.pledges.record(C, NOW + 30 * 86_400)).toMatchObject({ lapsed: 0 });
  expect(await start(db).get(`/v1/claims?pledger=${C}`)).toHaveLength(1);
});

test('blocking a single report or pledge takes its claim along', async () => {
  const db = openDb(':memory:');
  const { scorer } = start(db);
  const [pledge, other, report] = [pledgeEvent(keys.c, { at: NOW - 100, fuel: 'regular' }), pledgeEvent(keys.c, { at: NOW - 99, fuel: 'diesel' }), reportEvent(keys.a, { at: NOW - 50 })];
  for (const event of [pledge, other, report]) await scorer.handleEvent(event);
  for (const id of [pledge.id, report.id]) expect(await start(db, [id]).get(`/v1/claims?pledger=${C}`)).toEqual([]);
  expect(await start(db, [other.id]).get(`/v1/pledges?pledger=${C}`)).toEqual([]);
  expect(await start(db).get(`/v1/claims?pledger=${C}`)).toHaveLength(1);
});

test('a blocked person gets no passes for anonymous reports, with any of their keys', () => {
  const db = openDb(':memory:');
  const passes = start(db, [A]).scorer.passes;
  const keyId = passes.keys()[0]!.id;
  const blinded = [Buffer.alloc(256, 1).toString('base64url')];
  const payload = createHash('sha256').update(JSON.stringify([keyId, blinded])).digest('hex');
  const auth = finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [['u', 'https://x.example/v1/passes'], ['method', 'POST'], ['payload', payload]] }, keys.b);
  expect(() => passes.issue(auth, keyId, blinded, () => [A, B])).toThrow(/no passes to this account/);
});

test('blocking one key of a person covers the others, and a blocked key cannot move', async () => {
  const db = openDb(':memory:');
  const { scorer } = start(db);
  await scorer.handleEvent(reportEvent(keys.a));
  const move = (from: string, to: string, key: Uint8Array) => finalizeEvent(buildMoveTemplate({ from, to, signedBy: getPublicKey(key) === from ? 'from' : 'to' }, NOW), key);
  for (const key of [keys.a, keys.b]) await scorer.handleEvent(move(A, B, key));
  const blocked = start(db, [A]).scorer;
  expect(blocked.station('osm:node/1')).toBeNull();
  expect(await blocked.handleEvent(reportEvent(keys.b, { at: NOW + 1 }))).toBe('blocked');
  expect(await blocked.handleEvent(move(B, C, keys.c))).toBe('invalid');
  expect(start(db, [B]).scorer.station('osm:node/1')).toBeNull();
});

test('reads the list, and passes over a line it cannot read', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'blocked-')), 'blocked.txt');
  writeFileSync(file, `# spam\n${A}  2026-12-11 made-up prices\n\n${B}\n`);
  expect(loadBlocked(file)).toEqual([A, B]);
  expect(loadBlocked(`${file}.missing`)).toEqual([]);
  expect(loadBlocked(null)).toEqual([]);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  writeFileSync(file, `npub1oops\n${A}\n`);
  expect(loadBlocked(file)).toEqual([A]);
  expect(log.mock.calls[0]?.[0]).toContain('line 1');
  log.mockRestore();
});
