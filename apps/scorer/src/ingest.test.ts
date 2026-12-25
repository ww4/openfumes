import { buildFacilitiesTemplate, buildStationNameTemplate, KIND_POINTS, KIND_STATION_PRICE } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, NOW, pledgeEvent, recorder, reportEvent, station } from './testing.js';

function setup(db: Db = openDb(':memory:')) {
  const out = recorder();
  let time = NOW;
  const scorer = new Scorer({
    db, ctx: context([station('osm:node/1'), station('osm:node/2')]), publish: out.publish, now: () => time,
  });
  return { db, scorer, ...out, setTime: (t: number) => { time = t; } };
}
const count = (db: Db, table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
const kinds = (templates: EventTemplate[]) => templates.map((t) => t.kind).sort((a, b) => a - b);

test('a valid report is stored and published', async () => {
  const { db, scorer, published } = setup();
  expect(await scorer.handleEvent(reportEvent(keys.a))).toBe('processed');
  expect(count(db, 'reports')).toBe(1);
  expect(count(db, 'awards')).toBe(1);
  expect(db.prepare('SELECT fuel, payment, accepted, reason FROM line_results').all()).toEqual([
    { fuel: 'regular', payment: 'credit', accepted: 1, reason: null },
  ]);
  expect(kinds(published)).toEqual([KIND_POINTS, KIND_STATION_PRICE]);
  for (const t of published) expect(t.tags).toContainEqual(['rules', 'v2']);
});

test('the same event again is a duplicate', async () => {
  const { db, scorer, published } = setup();
  const event = reportEvent(keys.a);
  await scorer.handleEvent(event);
  const before = published.length;
  expect(await scorer.handleEvent(event)).toBe('duplicate');
  expect(published).toHaveLength(before);
  expect(count(db, 'reports')).toBe(1);
});

test('events that are not valid reports are not stored', async () => {
  const { db, scorer, published } = setup();
  const note = finalizeEvent({ kind: 1, created_at: NOW, tags: [], content: 'hi' }, keys.a);
  const forged = { ...reportEvent(keys.a), pubkey: getPublicKey(keys.b) };
  expect(await scorer.handleEvent(note)).toBe('invalid');
  expect(await scorer.handleEvent(forged)).toBe('invalid');
  expect(count(db, 'reports')).toBe(0);
  expect(published).toEqual([]);
});

test.each([
  [-601, 'dropped_clock'],
  [-600, 'processed'],
  [600, 'processed'],
  [601, 'dropped_clock'],
])('a live event created %i seconds from now is %s', async (offset, outcome) => {
  const { db, scorer } = setup();
  expect(await scorer.handleEvent(reportEvent(keys.a, { at: NOW + offset }))).toBe(outcome);
  expect(count(db, 'reports')).toBe(outcome === 'processed' ? 1 : 0);
});

test('a report with every line rejected is stored but publishes nothing', async () => {
  const { db, scorer, published } = setup();
  expect(await scorer.handleEvent(reportEvent(keys.a, { mills: 28990 }))).toBe('processed');
  expect(db.prepare('SELECT accepted, reason FROM line_results').all()).toEqual([{ accepted: 0, reason: 'out_of_band' }]);
  expect(published).toEqual([]);
});

test('replay rebuilds the same state and publishes nothing', async () => {
  const first = setup();
  // Created out of order: scoring follows the order of arrival, and replay must too.
  await first.scorer.handleEvent(reportEvent(keys.a, { at: NOW }));
  await first.scorer.handleEvent(reportEvent(keys.b, { at: NOW - 300, mills: 2890 }));
  await first.scorer.handleEvent(reportEvent(keys.c, { at: NOW - 100, mills: 3099, stationId: 'osm:node/2' }));
  const second = setup(first.db);
  second.scorer.replay();
  expect(second.scorer.station('osm:node/1')).toEqual(first.scorer.station('osm:node/1'));
  expect(second.scorer.station('osm:node/1')?.prices[0]?.status).toBe('confirmed');
  expect(second.scorer.totals()).toEqual(first.scorer.totals());
  expect(second.published).toEqual([]);
});

test('a failed publish does not undo the stored result', async () => {
  const { db, published } = setup();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const scorer = new Scorer({
    db, ctx: context([station('osm:node/1')]), now: () => NOW,
    publish: async (t) => {
      if (t.kind === KIND_POINTS) throw new Error('relay is down');
      published.push(t);
    },
  });
  expect(await scorer.handleEvent(reportEvent(keys.a))).toBe('processed');
  expect(count(db, 'awards')).toBe(1);
  expect(published.map((t) => t.kind)).toEqual([KIND_STATION_PRICE]);
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

test('awards carry the time of the report, so publishing one again gives the same event', async () => {
  const { scorer, published } = setup();
  await scorer.handleEvent(reportEvent(keys.a, { at: NOW - 500 }));
  expect(published.find((t) => t.kind === KIND_POINTS)?.created_at).toBe(NOW - 500);
});

test('an event that cannot be stored does not stop the others, and is tried again', async () => {
  const { db, scorer } = setup();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  db.exec("CREATE TRIGGER full BEFORE INSERT ON reports BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  expect(await scorer.handleEvent(reportEvent(keys.a))).toBe('failed');
  await scorer.handleBacklog([reportEvent(keys.b, { at: NOW - 50 })]);
  expect(scorer.problems).toEqual({ skipped: 0, failed: 2 });
  await scorer.retryFailed();
  expect(log).toHaveBeenCalledTimes(2); // once for each event, not for each try
  expect(scorer.station('osm:node/1')).toBeNull();

  db.exec('DROP TRIGGER full');
  await scorer.retryFailed();
  expect(scorer.problems).toEqual({ skipped: 0, failed: 0 });
  expect(count(db, 'reports')).toBe(2);
  expect(scorer.station('osm:node/1')?.prices[0]?.status).toBe('confirmed');
  log.mockRestore();
});

test('a stored report that no longer parses is left out at the start, and the rest still count', async () => {
  const first = setup();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bad = reportEvent(keys.a);
  await first.scorer.handleEvent(bad);
  await first.scorer.handleEvent(reportEvent(keys.b, { stationId: 'osm:node/2' }));
  first.db.prepare('UPDATE reports SET json = ? WHERE id = ?').run(JSON.stringify({ ...bad, tags: [] }), bad.id);
  const second = setup(first.db);
  second.scorer.replay();
  expect(second.scorer.problems.skipped).toBe(1);
  expect(log.mock.calls[0]?.[0]).toContain(bad.id);
  expect(second.scorer.station('osm:node/1')).toBeNull();
  expect(second.scorer.station('osm:node/2')).not.toBeNull();
  log.mockRestore();
});

test('two changes at one station in the same second get increasing times, so relays keep the newer one', async () => {
  const { scorer, published } = setup();
  await scorer.handleEvent(reportEvent(keys.a));
  await scorer.handleEvent(reportEvent(keys.b));
  const times = published.filter((t) => t.kind === KIND_STATION_PRICE).map((t) => t.created_at);
  expect(times).toEqual([NOW, NOW + 1]);
});

describe('backlog', () => {
  test('reports made while the scorer was down are scored, oldest first, with one price event per station', async () => {
    const { db, scorer, published } = setup();
    await scorer.handleBacklog([
      reportEvent(keys.b, { at: NOW - 5000 }),
      reportEvent(keys.a, { at: NOW - 9000 }),
      reportEvent(keys.c, { at: NOW - 7000, mills: 3099, stationId: 'osm:node/2' }),
    ]);
    expect(db.prepare('SELECT created_at FROM reports ORDER BY seq').pluck().all()).toEqual([
      NOW - 9000, NOW - 7000, NOW - 5000,
    ]);
    expect(published.filter((t) => t.kind === KIND_STATION_PRICE)).toHaveLength(2);
    expect(scorer.totals().get(getPublicKey(keys.a))?.points).toBe(35);
  });

  test('a report from the future is still dropped', async () => {
    const { db, scorer } = setup();
    await scorer.handleBacklog([reportEvent(keys.a, { at: NOW + 601 })]);
    expect(count(db, 'reports')).toBe(0);
  });
});

describe('while only approved keys may send', () => {
  const tagged = (template: EventTemplate, key: Uint8Array) => JSON.parse(JSON.stringify(finalizeEvent({ ...template, tags: [...template.tags, ['pass', 'x']] }, key)));
  function gated() {
    const out = recorder();
    const db = openDb(':memory:');
    const approved = new Set([getPublicKey(keys.a)]);
    const scorer = new Scorer({
      db, ctx: context([station('osm:node/1'), station('osm:node/7', 38.5, -89.8, { name: 'Gas station' })]), publish: out.publish, now: () => NOW,
      isApproved: (pubkey) => approved.has(pubkey),
    });
    return { db, scorer, approved };
  }
  const name = (key: Uint8Array) => buildStationNameTemplate({ stationId: 'osm:node/7', lat: 38.5, lon: -89.8, name: 'Corner Fuel', evidence: { from: 'sign' }, createdAt: NOW });

  test('what a key that is not approved sends does not count, with a pass tag or without', async () => {
    const { db, scorer } = gated();
    expect(await scorer.handleEvent(reportEvent(keys.b))).toBe('restricted');
    expect(await scorer.handleEvent(JSON.parse(JSON.stringify(finalizeEvent(name(keys.b), keys.b))))).toBe('restricted');
    expect(await scorer.handleEvent(tagged(name(keys.b), keys.b))).toBe('restricted');
    const pledge = pledgeEvent(keys.b);
    expect(await scorer.handleEvent(tagged(pledge, keys.b))).toBe('restricted');
    expect(await scorer.handleEvent(tagged(buildFacilitiesTemplate({ stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, facilities: { trucks: true }, forOsm: false, createdAt: NOW }), keys.b))).toBe('restricted');
    for (const table of ['reports', 'names', 'pledges', 'facility_reports']) expect(count(db, table)).toBe(0);
    expect(scorer.naming('osm:node/7').name).toBeNull();
  });

  test('an approved key sends as before, and a price report that claims a pass is left to the check of the pass', async () => {
    const { scorer } = gated();
    expect(await scorer.handleEvent(reportEvent(keys.a))).toBe('processed');
    expect(await scorer.handleEvent(JSON.parse(JSON.stringify(finalizeEvent(name(keys.a), keys.a))))).toBe('processed');
    const signed = reportEvent(keys.c);
    expect(await scorer.handleEvent(tagged(signed, keys.c))).toBe('invalid'); // not a pass
  });

  test('what the relay held while the scorer was away still counts, since the relay let it in', async () => {
    const { db, scorer } = gated();
    await scorer.handleBacklog([reportEvent(keys.b)]);
    expect(count(db, 'reports')).toBe(1);
  });
});
