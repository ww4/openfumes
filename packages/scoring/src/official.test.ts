import { matchOfficial, newerPrices, type OfficialStation, type Station } from './index.js';
import { brandsOf, readAddress } from './official.js';

// Made-up stations around one crossing. A metre north is this many degrees.
const M = 1 / 110_540;
const ours = (id: number, north: number, more: Partial<Station> = {}): Station => ({ id: `osm:node/${id}`, name: 'Gas station', brand: null, lat: 46 + north * M, lon: -72, region: 'CA-QC', country: 'CA', ...more });
const theirs = (ref: string, north: number, more: Partial<OfficialStation> = {}): OfficialStation => ({ ref, name: '1234-5678 Québec inc.', brand: 'Esso', address: '10 rue Exemple, Exempleville', lat: 46 + north * M, lon: -72, prices: {}, ...more });
const esso = { name: 'Esso', brand: 'Esso' }, shell = { name: 'Shell', brand: 'Shell' };

function match(official: OfficialStation[], stations: Station[]) {
  const { matched, unmatched } = matchOfficial(official, stations);
  return Object.fromEntries([...[...matched].map(([ref, m]) => [ref, `${m.stationId.slice(9)} ${m.reason}`]), ...unmatched]) as Record<string, string>;
}

test('the same address is the same station, also across a large lot and however the street is written', () => {
  expect(match([theirs('a', 0, { address: '14 rte Sainte-Anne ouest, Yamachiche' })], [ours(1, 200, { ...esso, address: '14 Route Sainte Anne Ouest, Yamachiche' })])).toEqual({ a: '1 address' });
  expect(match([theirs('a', 0, { address: '132 rte 132 ouest, New Richmond' })], [ours(1, 200, { ...esso, address: '132 QC-132 O, New Richmond' })])).toEqual({ a: '1 address' });
  // A new sign on an old lot
  expect(match([theirs('a', 0, { address: '10288 av. Papineau, Montréal' })], [ours(1, 7, { name: 'Ultramar', brand: 'Ultramar', address: '10288 Avenue Papineau, Montréal' })])).toEqual({ a: '1 address' });
});

test('without an address, the same brand close by is it, and another brand never is', () => {
  expect(match([theirs('a', 0)], [ours(1, 90, esso)])).toEqual({ a: '1 brand' });
  expect(match([theirs('a', 0)], [ours(1, 170, esso)])).toEqual({ a: 'too_far' });
  expect(match([theirs('a', 0)], [ours(1, 5, shell)])).toEqual({ a: 'other_brand' });
  expect(match([theirs('a', 0)], [])).toEqual({ a: 'nothing_near' });
  // A store under its own name that sells another's gas
  expect(match([theirs('a', 0, { name: 'Couche-Tard #1', brand: 'Irving' })], [ours(1, 20, { name: 'Couche-Tard', brand: null })])).toEqual({ a: '1 brand' });
});

test('house numbers far apart speak against it, unless the two are at the same spot', () => {
  const address = '80 Rue Autre, Exempleville';
  expect(match([theirs('a', 0)], [ours(1, 90, { ...esso, address })])).toEqual({ a: 'too_far' });
  expect(match([theirs('a', 0)], [ours(1, 20, { ...esso, address })])).toEqual({ a: '1 brand' });
  expect(match([theirs('a', 0)], [ours(1, 90, { ...esso, address: '12 Rue Exemple, Exempleville' })])).toEqual({ a: '1 brand' });
});

test('a station we know nothing about is it only at the same spot, with nothing else around', () => {
  expect(match([theirs('a', 0)], [ours(1, 10)])).toEqual({ a: '1 place' });
  expect(match([theirs('a', 0)], [ours(1, 80)])).toEqual({ a: 'other_brand' });
  expect(match([theirs('a', 0)], [ours(1, 10), ours(2, 60, shell)])).toEqual({ a: 'unclear' });
});

test('when two fit about as well, neither gets the price', () => {
  expect(match([theirs('a', 0)], [ours(1, 20, esso), ours(2, -40, esso)])).toEqual({ a: 'unclear' });
  expect(match([theirs('a', 0)], [ours(1, 5, esso), ours(2, -120, esso)])).toEqual({ a: '1 brand' });
  // Right there, under an older name, rather than the one down the road
  expect(match([theirs('a', 0)], [ours(1, 9, shell), ours(2, 138, esso)])).toEqual({ a: 'unclear' });
});

test('no station of ours gets two official ones, and none that is gone, a part of another or without a place takes part', () => {
  expect(match([theirs('far', 60), theirs('near', 4)], [ours(1, 0, esso)])).toEqual({ near: '1 brand', far: 'taken' });
  expect(match([theirs('a', 0)], [ours(1, 0, { ...esso, gone: 5 }), ours(2, 0, { ...esso, partOf: 'osm:node/9' })])).toEqual({ a: 'nothing_near' });
  expect(match([theirs('a', 0, { lat: null, lon: null })], [ours(1, 0, esso)])).toEqual({ a: 'no_place' });
});

test('reads brands and addresses the way both lists write them', () => {
  expect([...brandsOf('Petro Canada', null)]).toEqual([...brandsOf('Pétro-Canada')]);
  expect([...brandsOf('Essence+ de Canadian Tire')]).toEqual(['canadian-tire']);
  expect([...brandsOf('Pétro-T - Accomodation')]).toEqual(['petro-t']);
  expect(readAddress('205-A rte 343, Saint-Ambroise')).toMatchObject({ number: '205' });
  expect(readAddress('Km 381 rte Billy-Diamond, Baie-James')).toBeNull();
  expect(readAddress(undefined)).toBeNull();
});

test('for each fuel the newer price is shown, and cash prices stay beside it', () => {
  const p = (from: string, fuel: 'regular' | 'diesel' | 'midgrade', observedAt: number, payment: 'credit' | 'cash' = 'credit') => ({ from, fuel, observedAt, payment });
  const shown = newerPrices([p('driver', 'regular', 100), p('driver', 'regular', 50, 'cash'), p('driver', 'diesel', 300), p('driver', 'midgrade', 10)], [p('official', 'regular', 200), p('official', 'diesel', 200)]);
  expect(shown.map((x) => `${x.from} ${x.fuel} ${x.payment}`)).toEqual(['driver regular cash', 'driver diesel credit', 'driver midgrade credit', 'official regular credit']);
  expect(newerPrices([p('driver', 'regular', 200)], [p('official', 'regular', 200)])).toMatchObject([{ from: 'driver' }]);
  expect(newerPrices([], [])).toEqual([]);
});
