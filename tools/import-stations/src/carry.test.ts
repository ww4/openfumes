import type { Station } from '@openfumes/scoring';
import { carryOver, checkShrink } from './carry.js';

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
