import { UNNAMED, type StationId } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';
import { joinSites, readClearance, readContact, readFacilities, type Area, type Tags } from './sites.js';

const LAT = 38;
const M = 1 / 111_195;
/** A station some metres north of the first one */
const at = (n: number, metres: number, tags: Tags): [Station, Tags] => [
  { id: `osm:way/${n}`, name: tags.name ?? tags.brand ?? UNNAMED, brand: tags.brand ?? null, lat: LAT + metres * M, lon: -84, region: 'PADD2' },
  tags,
];
const area = (from: number, to: number, tags: Tags): Area => {
  const [west, south, east, north] = [-84.001, LAT + from * M, -83.999, LAT + to * M];
  return { tags, box: [west, south, east, north], geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } };
};
const join = (list: [Station, Tags][], areas: Area[] = []) =>
  joinSites(list.map(([s]) => s), new Map(list.map(([s, t]): [StationId, Tags] => [s.id, t])), areas);

test('the pumps for cars and for trucks become one truck stop, with the name people know', () => {
  const [cars, trucks] = join([
    at(1, 0, { brand: "Love's", hgv: 'no', toilets: 'yes' }),
    at(2, 80, { hgv: 'designated', 'fuel:HGV_diesel': 'yes', 'fuel:adblue': 'yes', maxheight: `14'6"` }),
  ]);
  expect(cars).toMatchObject({
    name: "Love's", facilities: { trucks: true, diesel: true, def: true, toilets: true }, truckPumps: { lat: trucks!.lat, lon: trucks!.lon }, clearanceIn: 174,
  });
  expect(cars!.partOf).toBeUndefined();
  // It stays in the list, since reports may name it.
  expect(trucks).toMatchObject({ id: 'osm:way/2', name: "Love's", partOf: 'osm:way/1', facilities: { trucks: true } });
});

test('the place next door stays its own station', () => {
  const trucks = at(2, 80, { brand: 'Pilot', hgv: 'yes' });
  const [shell] = join([at(1, 0, { brand: 'Shell', hgv: 'no' }), trucks]);
  expect(shell).toMatchObject({ facilities: { trucks: false } });
  expect(join([at(1, 0, { brand: 'Shell' }), at(2, 130, { hgv: 'yes' })]).map((s) => s.partOf)).toEqual([undefined, undefined]);
});

test('inside one area the pumps can be far apart, and the area says what the place has', () => {
  const grounds = area(-50, 500, { highway: 'services', brand: 'TA', hgv: 'yes', shower: 'yes' });
  const [cars, trucks] = join([at(1, 0, { brand: 'TA' }), at(2, 430, { hgv: 'yes' })], [grounds]);
  expect(cars!.facilities).toEqual({ trucks: true, showers: true });
  expect(trucks!.partOf).toBe('osm:way/1');
  // A station marked "no trucks" gets them from the area, unless they belong to another station in it.
  expect(join([at(1, 0, { brand: 'TA', hgv: 'no' })], [grounds])[0]!.facilities!.trucks).toBe(true);
  expect(join([at(1, 0, { brand: 'Shell', hgv: 'no' }), at(2, 60, { brand: 'TA', hgv: 'yes' })], [grounds])[0]!.facilities!.trucks).toBe(false);
});

test('a station without a name gets the one of the truck stop it is in', () => {
  const grounds = area(-50, 200, { highway: 'services', brand: 'Pilot', name: 'Pilot Travel Center', hgv: 'yes' });
  expect(join([at(1, 0, {})], [grounds])[0]).toMatchObject({ name: 'Pilot Travel Center', brand: 'Pilot' });
  expect(join([at(1, 0, {}), at(2, 50, { brand: 'Shell', hgv: 'yes' })], [grounds])[0]).toMatchObject({ name: 'Shell', partOf: 'osm:way/2' });
});

test('a station that nothing is known about is left as it was', () => {
  const [station, tags] = at(1, 0, { brand: 'Shell' });
  expect(join([[station, tags]])).toEqual([station]);
});

test.each([
  [{ hgv: 'no' }, { trucks: false }],
  [{ hgv: 'only' }, { trucks: true }],
  [{ hgv: 'no', 'fuel:HGV_diesel': 'yes' }, { trucks: true, diesel: true }],
  [{ 'fuel:HGV_diesel': 'no' }, {}], // says nothing about room for trucks
  [{ 'fuel:DEF': 'yes', 'fuel:adblue': 'No' }, { def: true }],
  [{ 'fuel:diesel': 'unknown', toilets: 'customers' }, { toilets: true }],
])('reads %j', (tags, expected) => {
  expect(readFacilities(tags as Tags)).toEqual(expected);
});

test.each([[`14'6"`, 174], [`13'`, 156], ['4.2', 165], ['4.2 m', 165], ['14', null], ['default', null], [`2'0"`, null], [undefined, null]])('reads a clearance of %s', (text, inches) => {
  expect(readClearance(text)).toBe(inches);
});

test('reads how to reach a place and when it is open', () => {
  expect(readContact({ phone: '+1 502-555-0100;+1 502-555-0101', opening_hours: 'Mo-Su 06:00-22:00', 'addr:housenumber': '100', 'addr:street': 'Main Street', 'addr:city': 'Springfield' }))
    .toEqual({ phone: '+1 502-555-0100', hours: 'Mo-Su 06:00-22:00', address: '100 Main Street, Springfield' });
  expect(readContact({ phone: 'ask inside', opening_hours: 'unknown', 'addr:street': 'Main Street' })).toEqual({});
});

test('reads what else is there', () => {
  expect(readFacilities({ opening_hours: '24/7', shop: 'convenience', compressed_air: 'yes', atm: 'no', 'payment:visa': 'yes', self_service: 'no' }))
    .toEqual({ open24: true, store: true, air: true, atm: false, cards: true, selfService: false });
  expect(readFacilities({ opening_hours: 'Mo-Su 06:00-22:00', shop: 'gas' })).toEqual({ open24: false });
});

test('reads which fuels are sold, and never that a grade of gasoline is not', () => {
  expect(readFacilities({ 'fuel:octane_87': 'no', 'fuel:octane_85': 'yes', 'fuel:Premium': 'yes', 'fuel:octane_89': 'no', 'fuel:e0': 'yes', 'fuel:Kerosene': 'yes', 'fuel:propane': 'no', 'fuel:dyed_diesel': 'yes', 'fuel:e15': 'yes' }))
    .toEqual({ regular: true, premium: true, ethanol_free: true, kerosene: true, propane: false, taxfree_diesel: true, unl88: true });
});
