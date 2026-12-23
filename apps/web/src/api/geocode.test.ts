import type { StationView } from '@openfumes/scorer/views';
import { findAddress, findPlaces } from './geocode.js';

const feature = (name: string | undefined, osm_key: string, at = [-85, 38], more = {}) => ({
  geometry: { coordinates: at }, properties: { name, osm_key, state: 'Kentucky', ...more },
});
const answer = (...features: object[]) => vi.stubGlobal('fetch', async () => Response.json({ features }));

test('a city comes before buildings named after it', async () => {
  answer(feature('Louisville Kentucky Temple', 'amenity', [-85.4, 38.3], { city: 'Pewee Valley' }), feature('Louisville', 'place', [-85.7, 38.2]));
  expect(await findPlaces('Louisville Kentucky')).toEqual([
    { label: 'Louisville, Kentucky', at: [-85.7, 38.2], kind: 'place=', name: 'Louisville' },
    { label: 'Louisville Kentucky Temple, Pewee Valley, Kentucky', at: [-85.4, 38.3], kind: 'amenity=', name: 'Louisville Kentucky Temple' },
  ]);
});

test('for a street address, the order is left alone', async () => {
  answer(feature(undefined, 'building', [-89, 38], { housenumber: '100', street: 'Main Street', city: 'Springfield' }), feature('Springfield', 'place'));
  expect((await findPlaces('100 Main Street Springfield'))[0]).toMatchObject({ label: '100 Main Street, Springfield, Kentucky', kind: 'building=', address: true });
});

describe('station address', () => {
  const station = (n: number): StationView => ({ id: `osm:node/${n}`, name: '', brand: null, lat: 38.5, lon: -89.8, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [] });
  const at = (properties: object) => vi.stubGlobal('fetch', vi.fn(async (_url: string) => Response.json({ features: [{ properties }] })));

  test('uses the number only when it belongs to the station', async () => {
    at({ osm_type: 'N', osm_id: 1, housenumber: '504', street: 'South Main Street', city: 'Springfield' });
    expect(await findAddress(station(1))).toBe('504 South Main Street, Springfield');
    expect(await findAddress(station(2))).toBe('South Main Street, Springfield');
  });

  test('uses the road when that is all there is, and asks only once', async () => {
    at({ osm_type: 'W', osm_id: 9, osm_key: 'highway', name: 'US 50', county: 'Sangamon County' });
    expect(await findAddress(station(3))).toBe('US 50, Sangamon County');
    expect(await findAddress(station(3))).toBe('US 50, Sangamon County');
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain('photon.komoot.io/reverse?lat=38.5&lon=-89.8');
  });
});

test('places are looked for in all of Canada too, from Newfoundland to the Arctic islands', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json({ features: [] }));
  vi.stubGlobal('fetch', fetch);
  await findPlaces('St. John\'s');
  const [west, south, east, north] = new URL(fetch.mock.calls[0]![0]).searchParams.get('bbox')!.split(',').map(Number) as [number, number, number, number];
  for (const [lon, lat] of [[-52.71, 47.56], [-85.93, 76.42], [-135.06, 60.72], [-157.86, 21.31], [-85.76, 38.25]] as const) {
    expect(lon > west && lon < east && lat > south && lat < north).toBe(true);
  }
});
