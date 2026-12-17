import type { ActivityCell, StationView } from '@openfumes/scorer/views';
import { exampleAnswers, exampleStations } from './example.js';
import { findHotSpot, order } from './hotspot.js';

const api = vi.hoisted(() => ({ cells: [] as unknown[], stations: new Map<string, unknown[]>(), failActivity: false }));
vi.mock('../api/client.js', () => ({
  getActivity: async () => {
    if (api.failActivity) throw new Error('offline');
    return { data: { days: 7, cells: api.cells }, fetchedAt: 0, fromCache: false };
  },
  getStations: async (bbox: number[]) => ({ data: api.stations.get(bbox.join(',')) ?? [], fetchedAt: 0, fromCache: false }),
}));

const cell = (id: string, shade: 1 | 2 | 3, lon: number): ActivityCell => ({
  id, shade, center: [lon + 0.5, 38.5], outline: [[lon, 38], [lon + 1, 38], [lon + 1, 39], [lon, 39], [lon, 38]],
});
const at = (lon: number, priced: boolean) => ({
  id: `s${lon}`, lat: 38.5, lon, prices: priced ? [{ fuel: 'regular', mills: 3099, freshness: 'fresh' }] : [],
}) as unknown as StationView;

beforeEach(() => {
  api.cells = [];
  api.stations.clear();
  api.failActivity = false;
});

test('the busiest areas come first, in a random order among themselves', () => {
  const cells = [cell('a', 1, 0), cell('b', 3, 1), cell('c', 3, 2), cell('d', 2, 3)];
  expect(order(cells, () => 0).map((c) => c.id)).toEqual(['b', 'c', 'd', 'a']);
  let n = 0;
  expect(order(cells, () => [0.1, 0.2, 0.9, 0.3][n++]!).map((c) => c.id)).toEqual(['c', 'b', 'd', 'a']);
});

test('it starts in a busy area with enough prices, and skips one without', async () => {
  api.cells = [cell('quiet', 3, -90), cell('busy', 2, -85)];
  api.stations.set('-90,38,-89,39', [at(-89.5, true), at(-89.4, false)]);
  api.stations.set('-85,38,-84,39', [at(-84.9, true), at(-84.85, true), at(-84.8, true), at(-84.7, false)]);
  expect(await findHotSpot(() => 0)).toEqual([[-84.9, 38.5], [-84.85, 38.5], [-84.8, 38.5]]);
});

test('with no busy area, or no answer, there is no place to start', async () => {
  expect(await findHotSpot()).toBeNull();
  api.failActivity = true;
  expect(await findHotSpot()).toBeNull();
});

test('the example answers the map, the list, truck mode and rewards mode', () => {
  const answer = exampleAnswers(() => 1_800_000_000);
  const all = exampleStations(1_800_000_000);
  const inBox = answer('/v1/stations?bbox=-86,38,-85.5,38.5') as StationView[];
  expect(inBox.length).toBeGreaterThan(10);
  expect(inBox.some((s) => s.prices.length > 0)).toBe(true);
  const trucks = answer('/v1/stations?bbox=-86,38,-85.5,38.5&has=trucks') as StationView[];
  expect(trucks.length).toBeGreaterThan(0);
  expect(trucks.every((s) => s.facilities?.trucks)).toBe(true);
  expect((answer('/v1/bounties') as StationView[]).length).toBe(all.filter((s) => s.potSats > 0).length);
  expect(answer('/v1/route')).toBeUndefined();
});
