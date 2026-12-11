import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { buildStationNameTemplate, parseReport, parseStationName } from './index.js';
import { KIND_CLAIM, KIND_PLEDGE, KIND_POINTS, KIND_REPORT, KIND_STATION_PRICE } from './kinds.js';

test('kind numbers match the spec', () => {
  expect([KIND_REPORT, KIND_POINTS, KIND_PLEDGE, KIND_CLAIM, KIND_STATION_PRICE]).toEqual([3660, 3661, 3662, 3663, 33660]);
});

const NAME = { stationId: 'osm:node/123', lat: 38.5267, lon: -89.8419, name: 'Corner Fuel', evidence: { from: 'sign' }, createdAt: 1796850000 } as const;

test('events from before the numbers changed are still read', () => {
  const template = buildStationNameTemplate(NAME);
  const tags = [['station', NAME.stationId], ...template.tags.filter(([name]) => name !== 'i' && name !== 'k')];
  const old = finalizeEvent({ ...template, kind: 1577, tags }, generateSecretKey());
  expect(parseStationName(old)).toMatchObject({ ok: true, value: { id: old.id, name: NAME.name, stationId: NAME.stationId } });
  expect(parseStationName(finalizeEvent({ ...template, tags }, generateSecretKey()))).toMatchObject({ ok: false });
  expect(parseReport(old)).toEqual({ ok: false, error: 'kind is not 3660' });
});
