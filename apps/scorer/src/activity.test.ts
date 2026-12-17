import { activity, ACTIVITY_MIN_CELLS } from './activity.js';

const NOW = 1_800_000_000;
const DAY = 86_400;

/** `n` stations at one place, newest price `days` ago */
const at = (lat: number, lon: number, days: number, n = 1) => Array.from({ length: n }, () => ({ lat, lon, newest: NOW - days * DAY }));
/** One station in each of `n` places far enough apart to be in different cells */
const spread = (n: number, days: number) => Array.from({ length: n }, (_, i) => at(30 + (i % 10) * 2, -120 + Math.floor(i / 10) * 3, days)).flat();

test('nothing to show is no cells, not a grid of empty ones', () => {
  expect(activity([], NOW)).toEqual({ days: 90, cells: [] });
});

test('looks back 7 days when enough places have prices', () => {
  const view = activity([...spread(ACTIVITY_MIN_CELLS, 2), ...at(38.2, -85.7, 20)], NOW);
  expect(view.days).toBe(7);
  expect(view.cells).toHaveLength(ACTIVITY_MIN_CELLS);
});

test('looks back further while few places have prices, and says how far', () => {
  expect(activity([...spread(3, 2), ...spread(ACTIVITY_MIN_CELLS, 20)], NOW).days).toBe(30);
  const quiet = activity([...at(38.2, -85.7, 2), ...at(36.1, -86.8, 60), ...at(25, -80.2, 120)], NOW);
  expect(quiet.days).toBe(90);
  expect(quiet.cells).toHaveLength(2);
});

test('shades each cell against the busiest one', () => {
  const view = activity([...at(38.25, -85.76, 1, 10), ...at(36.16, -86.78, 1, 3), ...at(39.1, -84.51, 1, 2)], NOW);
  expect(view.cells.map((c) => c.shade).sort()).toEqual([1, 2, 3]);
});

test('a cell is an area with a closed outline, and says nothing about who reported or when', () => {
  const [cell] = activity(at(38.25, -85.76, 1), NOW).cells;
  expect(Object.keys(cell!).sort()).toEqual(['center', 'id', 'outline', 'shade']);
  expect(cell!.outline.length).toBeGreaterThanOrEqual(7);
  expect(cell!.outline.at(-1)).toEqual(cell!.outline[0]);
  const [lon, lat] = cell!.center;
  expect(Math.hypot(lon + 85.76, lat - 38.25)).toBeLessThan(0.6);
});
