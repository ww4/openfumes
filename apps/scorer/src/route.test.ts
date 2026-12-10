import { stationsAlongRoute } from './route.js';
import { station } from './testing.js';
import type { LonLat } from './views.js';

const LAT = 38.5;
const M_PER_DEG_LAT = 111_195;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((LAT * Math.PI) / 180);
const north = (metres: number) => LAT + metres / M_PER_DEG_LAT;
const line: LonLat[] = [[-90, LAT], [-89.9, LAT], [-89.5, LAT], [-89, LAT]];

test('finds stations within the corridor, in driving order', () => {
  const found = stationsAlongRoute(
    line,
    [
      station('osm:node/3', north(5000), -89.4),
      station('osm:node/2', north(1500), -89.2),
      station('osm:node/1', LAT, -89.7),
      station('osm:node/4', LAT, -83.9), // beyond the end
    ],
    2000,
  );
  expect(found.map((f) => f.station.id)).toEqual(['osm:node/1', 'osm:node/2']);
  expect(found[0]!.offsetM).toBeLessThan(50);
  expect(Math.abs(found[1]!.offsetM - 1500)).toBeLessThan(50);
  expect(Math.abs(found[0]!.alongM - 0.3 * M_PER_DEG_LON)).toBeLessThan(100);
  expect(Math.abs(found[1]!.alongM - 0.8 * M_PER_DEG_LON)).toBeLessThan(100);
});

test('measures to the nearest part of a route that doubles back', () => {
  const uTurn: LonLat[] = [[-90, LAT], [-89.5, LAT], [-89.5, north(3000)], [-90, north(3000)]];
  const [found] = stationsAlongRoute(uTurn, [station('osm:node/1', north(2900), -89.9)], 2000);
  expect(found!.offsetM).toBeLessThan(150);
  expect(found!.alongM).toBeGreaterThan(0.5 * M_PER_DEG_LON);
});

test('no stations, or a line with one point, gives nothing', () => {
  expect(stationsAlongRoute(line, [], 2000)).toEqual([]);
  expect(stationsAlongRoute([[-90, LAT]], [station('osm:node/1', LAT, -85)], 2000)).toEqual([]);
});

test('a cross-country route stays fast', () => {
  const long: LonLat[] = Array.from({ length: 50_000 }, (_, i) => [-120 + i * 0.0008, 38 + Math.sin(i / 500)]);
  const stations = Array.from({ length: 60_000 }, (_, i) =>
    station(`osm:node/${i + 1}`, 35 + ((i * 7919) % 6000) / 1000, -120 + ((i * 104729) % 40000) / 1000),
  );
  const start = performance.now();
  expect(stationsAlongRoute(long, stations, 2000).length).toBeGreaterThan(100);
  expect(performance.now() - start).toBeLessThan(3000);
});
