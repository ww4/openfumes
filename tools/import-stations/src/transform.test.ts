import { readFileSync } from 'node:fs';
import type { Station } from '@openfumes/scoring';
import { groupByState, mergeStations, readGeojson, toStations } from './transform.js';

const sample = JSON.parse(readFileSync(new URL('../fixtures/overpass-sample.json', import.meta.url), 'utf8'));

test('maps Overpass elements to stations', () => {
  expect(toStations(sample, 'PADD2')).toEqual([
    { id: 'osm:way/200', name: 'Corner Fuel', brand: 'Marathon', lat: 38.2, lon: -84.2, region: 'PADD2' },
    { id: 'osm:node/100', name: 'Petro Truck Stop', brand: null, lat: 38.1, lon: -84.1, region: 'PADD2' },
    { id: 'osm:node/101', name: 'Shell', brand: 'Shell', lat: 38.11, lon: -84.11, region: 'PADD2' },
    { id: 'osm:relation/300', name: 'Gas station', brand: null, lat: 38.3, lon: -84.3, region: 'PADD2' },
  ]);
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
      ['KY', [1]],
      ['WV', [2]],
    ]);
  });
});
