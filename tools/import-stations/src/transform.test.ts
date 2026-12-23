import { readFileSync } from 'node:fs';
import type { Station } from '@openfumes/scoring';
import { PARTS } from './regions.js';
import { buildStations, groupByState, mergeStations, readGeojson, toStations } from './transform.js';

const sample = JSON.parse(readFileSync(new URL('../fixtures/overpass-sample.json', import.meta.url), 'utf8'));

test('maps Overpass elements to stations', () => {
  expect(toStations(sample, 'PADD2')).toEqual([
    { id: 'osm:way/200', name: 'Corner Fuel', brand: 'Marathon', lat: 38.2, lon: -84.2, region: 'PADD2' },
    { id: 'osm:node/100', name: 'Petro Truck Stop', brand: null, lat: 38.1, lon: -84.1, region: 'PADD2' },
    { id: 'osm:node/101', name: 'Shell', brand: 'Shell', lat: 38.11, lon: -84.11, region: 'PADD2' },
    { id: 'osm:relation/300', name: 'Gas station', brand: null, lat: 38.3, lon: -84.3, region: 'PADD2' },
  ]);
});

test('each country is built by itself: its own stations, its own regions, and nothing joined across the border', () => {
  const line = (type: string, id: number, geometry: object, tags: Record<string, string>) => JSON.stringify({ type: 'Feature', geometry, properties: { '@type': type, '@id': id, ...tags } });
  const at = (x: number, y = 0.5) => ({ type: 'Point', coordinates: [x, y] });
  // Every state and province is a strip one degree wide, with one station in it.
  const parts = [...Object.keys(PARTS.US), ...Object.keys(PARTS.CA)];
  const lines = parts.flatMap((part, i) => [
    line('relation', 1000 + i, { type: 'MultiPolygon', coordinates: [[[[i, 0], [i + 1, 0], [i + 1, 1], [i, 1], [i, 0]]]] }, { admin_level: '4', 'ISO3166-2': part }),
    line('node', i + 1, at(i + 0.5), { amenity: 'fuel', name: `In ${part}` }),
  ]);
  // Truck pumps without a name on one side, 40 m from a named station on the other. In one country they would be one truck stop.
  const border = Object.keys(PARTS.US).length;
  lines.push(line('node', 901, at(border - 0.0002, 0.2), { amenity: 'fuel', name: 'Border Stop' }), line('node', 902, at(border + 0.0002, 0.2), { amenity: 'fuel', hgv: 'yes' }));
  const osm = readGeojson(lines);
  const [us, canada] = [buildStations(osm, 'US'), buildStations(osm, 'CA')];
  expect([us.length, canada.length]).toEqual([52, 14]);
  expect(us.some((s) => 'country' in s || s.region.startsWith('CA-') || s.partOf)).toBe(false);
  expect(canada.every((s) => s.country === 'CA' && s.region.startsWith('CA-') && !s.partOf)).toBe(true);
  expect(canada.find((s) => s.id === 'osm:node/902')).toMatchObject({ name: 'Gas station', facilities: { trucks: true } });
  const usOnly = readGeojson(lines.filter((l) => !l.includes('"CA-')));
  expect(buildStations(usOnly, 'US')).toEqual(us);
  expect(() => buildStations(usOnly, 'CA')).toThrow('No stations found for CA-AB');
});

test('refuses a response that is not a complete Overpass result', () => {
  expect(() => toStations({}, 'PADD2')).toThrow();
  // Overpass answers 200 with partial elements and a remark when a query times out.
  expect(() => toStations({ ...sample, remark: 'runtime error: Query timed out' }, 'PADD2')).toThrow('timed out');
});

test('merges lists, dropping repeats and sorting by id', () => {
  const s = (id: string): Station => ({ id, name: id, brand: null, lat: 0, lon: 0, region: 'PADD2' });
  expect(mergeStations([[s('osm:way/2'), s('osm:node/9')], [s('osm:node/9'), s('osm:node/1')]]).map((x) => x.id)).toEqual([
    'osm:node/1',
    'osm:node/9',
    'osm:way/2',
  ]);
});

describe('osmium GeoJSON', () => {
  const feature = (type: string, id: number, geometry: object, tags: Record<string, string> = { amenity: 'fuel' }) =>
    JSON.stringify({ type: 'Feature', geometry, properties: { '@type': type, '@id': id, ...tags } });
  const ring = [[-84, 38], [-84, 38.2], [-84.4, 38.2], [-84, 38]];
  const box = (west: number, east: number) => [[[[west, 38], [east, 38], [east, 39], [west, 39], [west, 38]]]];
  const border = (state: string) => ({ boundary: 'administrative', admin_level: '4', 'ISO3166-2': `US-${state}` });

  test('becomes Overpass elements, using the centre of the bounding box as Overpass does', () => {
    const { elements } = readGeojson([
      feature('node', 1, { type: 'Point', coordinates: [-84.5, 38.5] }),
      feature('way', 2, { type: 'LineString', coordinates: ring }),
      feature('way', 2, { type: 'MultiPolygon', coordinates: [[ring]] }), // closed ways appear twice
      feature('relation', 3, { type: 'MultiPolygon', coordinates: [[ring]] }),
      feature('node', 4, { type: 'Point', coordinates: [-84.5, 38.5] }, { entrance: 'yes' }),
    ]);
    expect(elements).toEqual([
      { type: 'node', id: 1, lat: 38.5, lon: -84.5, tags: { amenity: 'fuel' } },
      { type: 'way', id: 2, center: { lat: 38.1, lon: -84.2 }, tags: { amenity: 'fuel' } },
      { type: 'relation', id: 3, center: { lat: 38.1, lon: -84.2 }, tags: { amenity: 'fuel' } },
    ]);
  });

  test('puts each station in the state whose border contains it, and drops the rest', () => {
    const osm = readGeojson([
      feature('node', 1, { type: 'Point', coordinates: [-84.5, 38.5] }),
      feature('node', 2, { type: 'Point', coordinates: [-82.5, 38.5] }),
      feature('node', 3, { type: 'Point', coordinates: [-70, 38.5] }),
      feature('relation', 10, { type: 'MultiPolygon', coordinates: box(-85, -83) }, border('KY')),
      feature('relation', 11, { type: 'MultiPolygon', coordinates: box(-83, -82) }, border('WV')),
    ]);
    const byState = groupByState(osm);
    expect([...byState].map(([state, elements]) => [state, elements.map((e) => e.id)])).toEqual([
      ['US-KY', [1]],
      ['US-WV', [2]],
    ]);
  });
});
