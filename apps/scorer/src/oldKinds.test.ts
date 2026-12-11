import { buildChargeReportTemplate, buildStationNameTemplate, OLD_KINDS, type Charger } from '@openfumes/protocol';
import { finalizeEvent } from 'nostr-tools/pure';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, NOW, pledgeEvent, recorder, reportEvent, station } from './testing.js';

const BLANK = { ...station('osm:node/3'), name: 'Gas station' };
const CHARGER: Charger = {
  id: 'afdc:1', name: 'City Garage', network: null, address: '', lat: 38.5267, lon: -89.8419, hours: null, customersOnly: false, teslaOnly: false, price: null,
  ports: [{ plug: 'ccs', kw: 350, fast: true, count: 2 }],
};

function setup(db = openDb(':memory:')) {
  const out = recorder();
  const scorer = new Scorer({ db, ctx: context([station('osm:node/1'), BLANK]), chargers: new Map([[CHARGER.id, CHARGER]]), now: () => NOW, publish: out.publish });
  return { db, scorer, ...out };
}

test('what was stored before the numbers changed still counts', async () => {
  const before = setup();
  await before.scorer.handleEvent(pledgeEvent(keys.c));
  for (const key of [keys.a, keys.b]) {
    const place = { lat: 38.5267, lon: -89.8419, createdAt: NOW };
    for (const event of [
      reportEvent(key),
      finalizeEvent(buildStationNameTemplate({ ...place, stationId: BLANK.id, name: 'Corner Fuel', evidence: { from: 'sign' } }), key),
      finalizeEvent(buildChargeReportTemplate({ ...place, chargerId: CHARGER.id, chargerName: CHARGER.name, observedAt: NOW, speed: 'fast', cost: { unit: 'kwh', mills: 480, session: 0 } }), key),
    ]) expect(await before.scorer.handleEvent(event)).toBe('processed');
  }

  for (const table of ['reports', 'names', 'charge_reports', 'pledges']) {
    for (const [old, kind] of Object.entries(OLD_KINDS)) {
      before.db.prepare(`UPDATE ${table} SET json = json_set(json, '$.kind', ?) WHERE json ->> '$.kind' = ?`).run(Number(old), kind);
    }
    expect(before.db.prepare(`SELECT count(*) FROM ${table} WHERE json ->> '$.kind' < 2000`).pluck().get()).toBeGreaterThan(0);
  }

  const after = setup(before.db);
  after.scorer.replay();
  expect(after.scorer.problems).toEqual({ skipped: 0, failed: 0 });
  expect(after.scorer.totals()).toEqual(before.scorer.totals());
  expect(after.scorer.station('osm:node/1')).toEqual(before.scorer.station('osm:node/1'));
  expect(after.scorer.naming(BLANK.id)).toMatchObject({ name: 'Corner Fuel', source: 'drivers' });
  expect(after.scorer.costs(CHARGER.id)).toEqual(before.scorer.costs(CHARGER.id));
  expect(after.scorer.costs(CHARGER.id)).toHaveLength(1);
});
