import { chainStops, LISTS, samsClubFuel, type AtpFeature } from './chainStops.js';

const list = (name: string) => LISTS.find((l) => l.list === name)!;
const feature = (properties: AtpFeature['properties'], coordinates = [-84.5, 38.2]): AtpFeature => ({
  geometry: { type: 'Point', coordinates },
  properties: { ref: '1', 'addr:state': 'KY', 'addr:country': 'US', amenity: 'fuel', ...properties },
});

test("a chain's truck stop becomes a stop with its region, address and store page", () => {
  const [stop] = chainStops(list('loves_us'), [feature({ hgv: 'yes', name: "Love's Travel Stop", brand: "Love's", 'addr:street_address': '1 Main St', 'addr:city': 'Georgetown', website: 'https://www.loves.com/locations/1', phone: '+1 502-555-0100' })]);
  expect(stop).toEqual({
    list: 'loves_us', ref: '1', chain: "Love's", name: "Love's Travel Stop", brand: "Love's", lat: 38.2, lon: -84.5, region: 'PADD2',
    address: '1 Main St, Georgetown', phone: '+1 502-555-0100', url: 'https://www.loves.com/locations/1',
  });
});

test('from chains with both, only stores marked for trucks', () => {
  expect(chainStops(list('loves_us'), [feature({ shop: 'truck_repair', amenity: null })])).toEqual([]);
  expect(chainStops(list('kwik_trip'), [feature({}), feature({ shower: 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('speedway_us'), [feature({}), feature({ 'fuel:adblue': 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('maverik'), [feature({}), feature({ hgv: 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('race_trac_us'), [feature({}), feature({ hgv: 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('seven_eleven_ca_us'), [feature({}), feature({ 'fuel:adblue': 'yes', ref: '2' }), feature({ 'fuel:adblue': 'yes', ref: '3', 'addr:country': 'CA', 'addr:state': 'ON' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('sheetz'), [feature({ 'fuel:diesel': 'yes' }), feature({ 'fuel:HGV_diesel': 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
  expect(chainStops(list('thorntons_us'), [feature({}), feature({ shower: 'yes', ref: '2' })]).map((s) => s.ref)).toEqual(['2']);
});

test('a truck scale is named for the truck stop it stands at, and closed ones are left out', () => {
  const scales = chainStops(list('cat_scale_ca_us'), [
    feature({ amenity: 'weighbridge', located_in: 'Pilot Travel Center #123', name: 'CAT Scale' }),
    feature({ amenity: 'weighbridge', located_in: 'TEMP CLOSED - Love’s Travel Stop', name: 'CAT Scale', ref: '2' }),
  ]);
  expect(scales).toEqual([expect.objectContaining({ chain: 'CAT Scale', name: 'Pilot Travel Center', brand: 'Pilot Travel Center', names: ['Pilot Travel Center'] })]);
});

test('stores outside the states, or without a place or a number, are left out', () => {
  const pilot = list('pilot_flying_j');
  expect(chainStops(pilot, [feature({ 'addr:state': 'AB', 'addr:country': 'CA' })])).toEqual([]);
  expect(chainStops(pilot, [{ ...feature({}), geometry: null }])).toEqual([]);
  expect(chainStops(pilot, [feature({ ref: null })])).toEqual([]);
  expect(chainStops(pilot, [feature({ website: 'http://insecure.example' })])[0]).not.toHaveProperty('url');
});

test("a Sam's Club gas station gets its fuel center page, and the club itself and other countries are left out", () => {
  const club = (properties: AtpFeature['properties']) => feature({ ref: '12_fuel', 'addr:city': "St. Mary's Grove", ...properties });
  expect(samsClubFuel([club({}), club({ ref: '12', amenity: null }), club({ 'addr:state': 'PR' })])).toEqual([
    { list: 'sams_club', ref: '12', lat: 38.2, lon: -84.5, url: 'https://www.samsclub.com/club/12-st-marys-grove-ky/fuel-center' },
  ]);
});
