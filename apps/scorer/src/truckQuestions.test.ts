import { buildFacilitiesTemplate, buildStationNameTemplate, KIND_CLAIM, parseClaim, type Facilities } from '@openfumes/protocol';
import Database from 'better-sqlite3';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, pledgeEvent as anyPledge, reference, reportEvent, station } from './testing.js';
import { loadTruckQuestions, withListedNames } from './truckQuestions.js';

const ourKey = generateSecretKey();
const pledgeEvent: typeof anyPledge = (key, opts) => anyPledge(key, { scorer: getPublicKey(ourKey), ...opts });
const [A, B, C] = [keys.a, keys.b, keys.c].map(getPublicKey) as [string, string, string];
const ID = 'osm:node/1';
const says = (key: Uint8Array, facilities: Facilities, at = NOW + 60, stationId = ID): Event =>
  JSON.parse(JSON.stringify(finalizeEvent(buildFacilitiesTemplate({ stationId, lat: 38.5267, lon: -89.8419, facilities, forOsm: true, createdAt: at }), key)));

function setup(db: Db = openDb(':memory:'), questions = new Map([[ID, { priority: 12, sources: ['osm_score' as const, 'atp' as const] }]])) {
  const ctx = { ...context([station(ID), station('osm:node/2'), station('osm:node/3', undefined, undefined, { facilities: { trucks: true } })]), scorerPubkey: getPublicKey(ourKey) };
  let time = NOW;
  const published: Event[] = [];
  const scorer = new Scorer({ db, ctx, now: () => time, publish: async (t) => void published.push(finalizeEvent(t, ourKey)) });
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, truckQuestions: questions, reference, router: noRouter, now: () => time });
  const get = async (url: string) => (await api.inject(url)).json();
  const view = async (id = ID) => (await get('/v1/stations?bbox=-90,38,-89,39')).find((s: { id: string }) => s.id === id);
  return {
    db, scorer, get, view, setTime: (t: number) => { time = t; },
    claims: () => published.filter((e) => e.kind === KIND_CLAIM).map((e) => { const c = parseClaim(e); if (!c.ok) throw new Error(c.error); return c.value; }),
  };
}

test('the second driver to agree on whether semis fit wins a pledge for it, and no price does', async () => {
  const s = setup();
  const pledge = pledgeEvent(keys.a, { facility: 'trucks', sats: 300 });
  expect(await s.scorer.handleEvent(pledge)).toBe('processed');
  expect(await s.view()).toMatchObject({ potSats: 0, pledgeCount: 0, truckSats: 300 });

  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  expect(s.claims()).toEqual([]);

  await s.scorer.handleEvent(says(keys.b, { trucks: true })); // one driver: not settled yet
  expect(s.claims()).toEqual([]);
  const second = says(keys.c, { trucks: true, showers: true }, NOW + 120);
  await s.scorer.handleEvent(second);
  expect(s.claims()).toEqual([expect.objectContaining({ pledgeId: pledge.id, reportId: second.id, pledger: A, reporter: C, sats: 300, settled: { facility: 'trucks', has: true } })]);
  expect((await s.view()).truckSats).toBeUndefined();

  const [claim] = await s.get(`/v1/claims?pledger=${A}`);
  expect(claim).toMatchObject({ reporter: C, sats: 300, settled: { facility: 'trucks', has: true }, status: 'unpaid' });
  expect(claim.price).toBeUndefined();

  // Settled once: a third driver wins nothing more.
  await s.scorer.handleEvent(says(keys.a, { trucks: true }, NOW + 180));
  expect(s.claims()).toHaveLength(1);
});

test('a "no" settles it as well as a "yes", and the pledger cannot win their own pledge', async () => {
  const s = setup();
  const pledge = pledgeEvent(keys.a, { facility: 'trucks', stationId: 'osm:node/2' });
  await s.scorer.handleEvent(pledge);
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(says(keys.b, { trucks: false }, NOW + 60, 'osm:node/2'));
  await s.scorer.handleEvent(says(keys.a, { trucks: false }, NOW + 61, 'osm:node/2'));
  expect(s.claims()).toEqual([]);
  expect(await s.get(`/v1/claims?pledger=${A}`)).toEqual([]);
});

test('an answer that does not settle it, or comes after the pledge ran out, wins nothing', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { facility: 'trucks', days: 1 }));
  await s.scorer.handleEvent(says(keys.b, { trucks: true }));
  await s.scorer.handleEvent(says(keys.c, { trucks: false }, NOW + 61)); // they disagree, so nothing is settled
  expect(s.claims()).toEqual([]);
  const late = setup();
  await late.scorer.handleEvent(pledgeEvent(keys.a, { facility: 'trucks', days: 1 }));
  await late.scorer.handleEvent(says(keys.b, { trucks: true }, NOW + 2 * 86_400));
  await late.scorer.handleEvent(says(keys.c, { trucks: true }, NOW + 2 * 86_400 + 1));
  expect(late.claims()).toEqual([]);
});

test('possible truck stops are asked about until it is known, most likely first', async () => {
  const questions = new Map([
    [ID, { priority: 8, sources: ['osm_score' as const] }],
    ['osm:node/2', { priority: 14, sources: ['atp' as const, 'osm_score' as const] }],
    ['osm:node/3', { priority: 20, sources: ['atp' as const] }], // OpenStreetMap already says so
  ]);
  const s = setup(undefined, questions);
  expect((await s.view()).truckQuestion).toEqual({ sources: ['osm_score'] });
  expect((await s.view('osm:node/3')).truckQuestion).toBeUndefined();
  expect((await s.get('/v1/truck-questions?bbox=-90,38,-89,39')).map((v: { id: string }) => v.id)).toEqual(['osm:node/2', ID]);

  await s.scorer.handleEvent(says(keys.a, { trucks: false }));
  expect((await s.view()).truckQuestion).toEqual({ sources: ['osm_score'] }); // one driver is not enough
  await s.scorer.handleEvent(says(keys.b, { trucks: false }, NOW + 61));
  expect((await s.view()).truckQuestion).toBeUndefined();
  expect((await s.get('/v1/truck-questions?bbox=-90,38,-89,39')).map((v: { id: string }) => v.id)).toEqual(['osm:node/2']);
  expect((await s.get('/v1/truck-questions?bbox=nonsense')).message).toBeDefined();
});

test('a question can carry the store list name for a station OpenStreetMap has no name for', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'truck-'));
  const path = join(dir, 'q.ndjson');
  writeFileSync(path, [
    JSON.stringify({ station: ID, priority: 10, sources: ['atp'], name: 'Frankfort Truck Stop (Midway)', from: 'Valero' }),
    JSON.stringify({ station: 'osm:node/2', priority: 10, sources: ['atp'], name: '  ', from: 'Valero' }),
    JSON.stringify({ station: 'osm:node/3', priority: 10, sources: ['atp'], name: 'Not used', from: 'Shell' }),
  ].join('\n'));
  const questions = loadTruckQuestions(path);
  expect(questions.get(ID)?.listedAs).toEqual({ name: 'Frankfort Truck Stop (Midway)', from: 'Valero' });
  expect(questions.get('osm:node/2')?.listedAs).toBeUndefined();
  const stations = new Map([station(ID), station('osm:node/2'), station('osm:node/3', undefined, undefined, { name: 'Shell on Main' })].map((s) => [s.id, { ...s, name: s.name.startsWith('Station') ? 'Gas station' : s.name }]));
  expect(withListedNames(stations, questions)).toBe(1);
  expect(stations.get(ID)?.listedAs).toEqual({ name: 'Frankfort Truck Stop (Midway)', from: 'Valero' });
  expect(stations.get('osm:node/3')?.listedAs).toBeUndefined();

  // Shown as the store list's, and drivers who agree on another name win
  const db = openDb(':memory:');
  const ctx = { ...context([...stations.values()]), scorerPubkey: getPublicKey(ourKey) };
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish: async () => {} });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const view = async () => (await (await api.inject('/v1/stations?bbox=-90,38,-89,39')).json()).find((v: { id: string }) => v.id === ID);
  expect(await view()).toMatchObject({ name: 'Frankfort Truck Stop (Midway)', nameSource: 'list', nameFrom: 'Valero' });
  expect((await (await api.inject('/v1/search?q=frankfort+truck')).json()).map((v: { id: string }) => v.id)).toEqual([ID]);
  const named = (key: Uint8Array, at: number) => JSON.parse(JSON.stringify(finalizeEvent(buildStationNameTemplate({ stationId: ID, lat: 38.5267, lon: -89.8419, name: 'Midway Fuel', evidence: { from: 'sign' }, createdAt: at }), key)));
  await scorer.handleEvent(named(keys.a, NOW));
  expect(await view()).toMatchObject({ name: 'Frankfort Truck Stop (Midway)', nameSource: 'list' }); // one driver is not enough
  await scorer.handleEvent(named(keys.b, NOW + 1));
  expect(await view()).toMatchObject({ name: 'Midway Fuel', nameSource: 'drivers' });
  expect((await view()).nameFrom).toBeUndefined();
  expect((await (await api.inject('/v1/search?q=midway+fuel')).json()).map((v: { id: string }) => v.id)).toEqual([ID]);
});

test('reads the list of possible truck stops, skipping what makes no sense', () => {
  const dir = mkdtempSync(join(tmpdir(), 'truck-'));
  const path = join(dir, 'q.ndjson');
  writeFileSync(path, [
    JSON.stringify({ station: 'osm:way/5', priority: 12, sources: ['osm_score', 'made_up'] }),
    JSON.stringify({ station: 'osm:way/5', priority: 9, sources: ['atp'] }),
    JSON.stringify({ station: 'osm:node/7', priority: 'high' }),
    JSON.stringify({ station: 'somewhere' }),
    '{not json',
    '',
  ].join('\n'));
  expect(loadTruckQuestions(path, new Map([['osm:node/7', 'osm:way/8']]))).toEqual(new Map([
    ['osm:way/5', { priority: 12, sources: ['osm_score', 'atp'] }],
    ['osm:way/8', { priority: 0, sources: [] }],
  ]));
  expect(loadTruckQuestions(join(dir, 'missing.ndjson')).size).toBe(0);
});

test('claims from before keep every row and can then be won by an answer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claims-'));
  const path = join(dir, 'old.sqlite');
  // A database whose claims table is as it was before answers could win one
  openDb(path).close();
  const old = new Database(path);
  old.pragma('foreign_keys = OFF');
  old.exec(`
    DROP TABLE claims;
    CREATE TABLE claims (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, pledge_id TEXT NOT NULL UNIQUE REFERENCES pledges (id),
      report_id TEXT NOT NULL REFERENCES reports (id), pledger TEXT NOT NULL, reporter TEXT NOT NULL, station_id TEXT NOT NULL, sats INTEGER NOT NULL,
      created_at INTEGER NOT NULL, fuel TEXT NOT NULL, payment TEXT NOT NULL, mills INTEGER NOT NULL, confirmed INTEGER NOT NULL, paid_at INTEGER, receipt_id TEXT);
  `);
  old.pragma('foreign_keys = ON');
  const report = reportEvent(keys.b);
  old.prepare('INSERT INTO reports (id, pubkey, created_at, json) VALUES (?, ?, ?, ?)').run(report.id, B, NOW, JSON.stringify(report));
  old.prepare("INSERT INTO pledges (id, pubkey, station_id, sats, created_at, expires_at, status, json) VALUES ('p1', ?, ?, 500, ?, ?, 'claimed', '{\"tags\":[]}')").run(A, ID, NOW, NOW + 99);
  old.prepare(`INSERT INTO claims (seq, id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, fuel, payment, mills, confirmed, paid_at)
    VALUES (7, 'c1', 'p1', ?, ?, ?, ?, 500, ?, 'regular', 'credit', 2899, 1, ?)`).run(report.id, A, B, ID, NOW, NOW + 5);
  old.prepare("INSERT INTO receipts (id, claim_id, json) VALUES ('z1', 'c1', '{}')").run();
  old.close();

  const db = openDb(path);
  expect(db.prepare('SELECT seq, id, fuel, mills, paid_at, settled FROM claims').all()).toEqual([{ seq: 7, id: 'c1', fuel: 'regular', mills: 2899, paid_at: NOW + 5, settled: null }]);
  expect(db.pragma('foreign_key_check')).toEqual([]);
  expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  expect(() => db.prepare("INSERT INTO receipts (id, claim_id, json) VALUES ('z2', 'nope', '{}')").run()).toThrow(); // still checked

  const s = setup(db);
  await s.scorer.handleEvent(pledgeEvent(keys.a, { facility: 'trucks' }));
  await s.scorer.handleEvent(says(keys.b, { trucks: true }));
  await s.scorer.handleEvent(says(keys.c, { trucks: true }, NOW + 61));
  expect(s.claims()).toHaveLength(1);
  expect(openDb(path).prepare('SELECT count(*) FROM claims').pluck().get()).toBe(2); // opening again changes nothing
});
