import type { Station } from '@openfumes/scoring';
import { carryOver, checkShrink, MIN_STATIONS, nextList } from './carry.js';

const station = (id: string, more: Partial<Station> = {}): Station => ({ id, name: 'Corner Fuel', brand: null, lat: 38.5, lon: -89.8, region: 'PADD2', ...more });
const NOW = 1797100000;
/** About 30 m north */
const NEAR = 38.5 + 30 / 111_195;

test('a station that stays keeps its history, and a changed facility is dated', () => {
  const before = [station('osm:node/1', { facilities: { toilets: true, atm: false }, was: ['osm:node/9'], changed: { atm: 100 } })];
  const after = [station('osm:node/1', { facilities: { atm: false } })];
  expect(carryOver(before, after, NOW)).toEqual([station('osm:node/1', { facilities: { atm: false }, was: ['osm:node/9'], changed: { atm: 100, toilets: NOW } })]);
});

test('the first list dates nothing', () => {
  expect(carryOver([], [station('osm:node/1', { facilities: { atm: true } })], NOW)).toEqual([station('osm:node/1', { facilities: { atm: true } })]);
});

test('a redrawn station takes over the old id', () => {
  const before = [station('osm:node/1', { brand: 'Shell', facilities: { air: true }, was: ['osm:node/7'] })];
  const after = [station('osm:way/2', { name: "Joe's", brand: 'Shell', lat: NEAR, facilities: { air: true } })];
  expect(carryOver(before, after, NOW)).toEqual([station('osm:way/2', { name: "Joe's", brand: 'Shell', lat: NEAR, facilities: { air: true }, was: ['osm:node/7', 'osm:node/1'] })]);
});

test('a station that closed stays, marked gone, and so does one that is still gone', () => {
  const before = [station('osm:node/1'), station('osm:node/3', { gone: 50 })];
  const after = [station('osm:node/2', { name: 'Other', lat: NEAR })];
  expect(carryOver(before, after, NOW)).toEqual([station('osm:node/1', { gone: NOW }), station('osm:node/2', { name: 'Other', lat: NEAR }), station('osm:node/3', { gone: 50 })]);
});

test('a station that is back is no longer gone', () => {
  expect(carryOver([station('osm:node/1', { gone: 50 })], [station('osm:node/1')], NOW)).toEqual([station('osm:node/1')]);
});

test('too far apart is another station', () => {
  const after = carryOver([station('osm:node/1')], [station('osm:node/2', { lat: 38.5 + 80 / 111_195 })], NOW);
  expect(after.find((s) => s.id === 'osm:node/2')?.was).toBeUndefined();
  expect(after.find((s) => s.id === 'osm:node/1')?.gone).toBe(NOW);
});

test('two redrawn side by side each find the nearest', () => {
  const before = [station('osm:node/1'), station('osm:node/2', { lat: 38.5004 })];
  const after = [station('osm:way/11', { lat: 38.50005 }), station('osm:way/12', { lat: 38.50035 })];
  const result = new Map(carryOver(before, after, NOW).map((s) => [s.id, s]));
  expect(result.get('osm:way/11')?.was).toEqual(['osm:node/1']);
  expect(result.get('osm:way/12')?.was).toEqual(['osm:node/2']);
});

test('a list that lost too many stations is refused', () => {
  const many = Array.from({ length: 100 }, (_, i) => station(`osm:node/${i + 1}`));
  expect(() => checkShrink(many, many.slice(0, 98))).not.toThrow();
  expect(() => checkShrink(many, many.slice(0, 90))).toThrow('Not replacing it');
});

describe('two countries', () => {
  const many = (count: number, from: number, more: Partial<Station> = {}) => Array.from({ length: count }, (_, i) => station(`osm:node/${from + i}`, { name: `Stop ${from + i}`, lat: 30 + (i % 1000) * 0.01, lon: -100 + Math.floor(i / 1000) * 0.01, ...more }));
  const inCanada = { country: 'CA', region: 'CA-ON' } as const;
  const us = many(MIN_STATIONS.US + 1000, 1);
  const canada = many(MIN_STATIONS.CA + 1000, 5_000_000, inCanada);
  const make = (over: Partial<Parameters<typeof nextList>[0]>) => {
    const warnings: string[] = [];
    const list = nextList({ previous: [...us, ...canada], us, canada, now: NOW, ...over }, (line) => warnings.push(line));
    const live = list.filter((s) => s.gone === undefined);
    return { list, warnings, us: live.filter((s) => !s.country).length, canada: live.filter((s) => s.country === 'CA').length };
  };

  test('a server whose last list has no Canada gets it, and nothing changes for the US', () => {
    const { list, warnings } = make({ previous: us });
    expect(warnings).toEqual([]);
    expect(list.filter((s) => !s.country)).toEqual([...us].sort((a, b) => (a.id < b.id ? -1 : 1)));
    expect(list.filter((s) => s.country === 'CA')).toHaveLength(canada.length);
    expect(list.some((s) => s.changed || s.was || s.gone)).toBe(false);
  });

  test('losing part of Canada is noticed, although it hardly shows in the total', () => {
    const some = canada.slice(0, MIN_STATIONS.CA + 100);
    expect(some.length + us.length).toBeGreaterThan(0.97 * (canada.length + us.length));
    const lost = make({ canada: some });
    expect(lost.canada).toBe(canada.length);
    expect(lost.warnings).toEqual([expect.stringMatching(/Canada stays as it was, with 10000 stations: The new list has 9100 stations in Canada, the last one 10000/)]);
    expect(make({ canada: [] }).warnings[0]).toContain('Only 0 stations found in Canada');
  });

  test('a Canadian extract that fails holds up nothing in the US', () => {
    const result = make({ canada: { problem: 'curl: (28) timed out' }, us: us.slice(1) });
    expect([result.us, result.canada]).toEqual([us.length - 1, canada.length]);
    expect(result.warnings[0]).toContain('timed out');
  });

  test('when it fails on the first night, the Canadian list that came with the app is used', () => {
    const result = make({ previous: us, shipped: [...us, ...canada], canada: { problem: 'no answer' } });
    expect(result.canada).toBe(canada.length);
    expect(make({ previous: us, canada: { problem: 'no answer' } }).canada).toBe(0);
  });

  test('a US list that shrank or is far too short stops everything, whatever Canada has', () => {
    expect(() => make({ previous: [...many(MIN_STATIONS.US + 9000, 1), ...canada] })).toThrow('in the United States');
    expect(() => make({ previous: canada, us: us.slice(0, 5) })).toThrow('Only 5 stations found in the United States');
  });

  test('a station never changes country, also when both extracts have it', () => {
    const both = { ...us[0]!, ...inCanada };
    const { list } = make({ canada: [...canada, both] });
    expect(list.filter((s) => s.id === both.id)).toEqual([us[0]]);
    // A border that moved: gone from the US list and now found in Canada
    const moved = make({ us: us.slice(1), canada: [...canada, both] });
    expect(moved.list.filter((s) => s.id === both.id)).toEqual([{ ...us[0], gone: NOW }]);
  });
});
