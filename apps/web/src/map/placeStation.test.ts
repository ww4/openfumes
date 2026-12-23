import type { StationView } from '@openfumes/scorer/views';
import type { Place } from '../api/geocode.js';
import { ADDRESS_MATCH_M, distinctWords, KIND_MATCH_M, NAME_MATCH_M, namesMatch, stationAt, type Lookups } from './placeStation.js';

// 0.001 degrees of latitude is about 111 m.
const north = (lat: number, metres: number) => lat + metres / 111_195;
const station = (id: number, name: string, metresNorth: number, brand: string | null = null): StationView => ({
  id: `osm:way/${id}`, name, brand, lat: north(46.3212, metresNorth), lon: -122.9123, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0,
  pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
});
const place = (more: Partial<Place>): Place => ({ label: 'x', at: [-122.9123, 46.3212], ...more });
/** A server that has these stations: search by every given word, or all within a box */
function server(stations: StationView[]): Lookups & { searched: string[] } {
  const searched: string[] = [];
  return {
    searched,
    search: async (name) => { searched.push(name); return stations.filter((s) => distinctWords(name).every((w) => ` ${distinctWords(s.name).join(' ')} `.includes(` ${w} `))); },
    around: async () => stations,
  };
}

test('only the words that pick a name out count, unless there are no others', () => {
  expect(distinctWords('Space Age Travel Center')).toEqual(['space', 'age']);
  expect(distinctWords("Love's Travel Stop & Country Store")).toEqual(['loves', 'country']);
  expect(distinctWords('Travel Center')).toEqual(['travel', 'center']);
  expect(namesMatch('Space Age Travel Center', { name: 'Space Age', brand: null })).toBe(true);
  expect(namesMatch('Space Age Travel Center', { name: 'Gas station', brand: 'Space Age' })).toBe(true);
  expect(namesMatch('Space Age Travel Center', { name: 'Shell', brand: null })).toBe(false);
});

test('Space Age Travel Center opens Space Age, not the nameless truck pumps nearer to it', async () => {
  const s = server([station(1, 'Space Age', 85), station(2, 'Gas station', 24)]);
  expect((await stationAt(place({ name: 'Space Age Travel Center', kind: 'landuse=retail' }), s))?.id).toBe('osm:way/1');
  expect(s.searched).toEqual(['space age']); // only the words that pick it out, so an older server finds it too
});

test('of two stations with the same name, the nearer one; too far away, none', async () => {
  const s = server([station(1, 'Pilot', 250), station(2, 'Pilot', 60), station(3, 'Pilot', -NAME_MATCH_M - 50)]);
  expect((await stationAt(place({ name: 'Pilot Travel Center', kind: 'highway=services' }), s))?.id).toBe('osm:way/2');
  const far = server([station(3, 'Pilot', NAME_MATCH_M + 50)]);
  expect(await stationAt(place({ name: 'Pilot Travel Center', kind: 'shop=convenience' }), far)).toBeNull();
});

test('a town, or a plain address next to a station, keeps the pin', async () => {
  const s = server([station(1, 'Frankfort Fuel', 20)]);
  expect(await stationAt(place({ name: 'Frankfort', kind: 'place=city' }), s)).toBeNull();
  expect(await stationAt(place({ kind: 'building=yes', address: true }), s)).toBeNull();
  expect(await stationAt(place({ kind: 'highway=residential', name: 'Frankfort Road' }), s)).toBeNull();
});

test('another business beside a station keeps the pin', async () => {
  const s = server([station(1, 'Shell', 30)]);
  expect(await stationAt(place({ name: "McDonald's", kind: 'amenity=fast_food' }), s)).toBeNull();
});

test('a named business with a street address still opens the station of that name', async () => {
  const s = server([station(1, "Buc-ee's", 78)]);
  expect((await stationAt(place({ name: "Buc-ee's", kind: 'shop=convenience', address: true }), s))?.id).toBe('osm:way/1');
});

test('a fuel station or services with no matching name opens the one station right there, but not one of two', async () => {
  expect((await stationAt(place({ name: 'Southern Pride Truck Stop', kind: 'highway=services' }), server([station(1, 'BP', 12)])))?.id).toBe('osm:way/1');
  expect(await stationAt(place({ name: 'Southern Pride', kind: 'highway=services' }), server([station(1, 'BP', 12), station(2, 'Shell', 60)]))).toBeNull();
  expect(await stationAt(place({ kind: 'amenity=fuel' }), server([station(1, 'BP', KIND_MATCH_M + 20)]))).toBeNull();
  expect(await stationAt(place({ name: 'Southern Pride', kind: 'landuse=retail' }), server([station(1, 'BP', 12)]))).toBeNull(); // not a fuel place
});

test('a station not loaded on the map is found by asking the server, and a server that does not answer leaves the pin', async () => {
  const lookups: Lookups = { search: vi.fn(async () => [station(9, 'Space Age', 85)]), around: vi.fn(async () => []) };
  expect((await stationAt(place({ name: 'Space Age Travel Center', kind: 'landuse=retail' }), lookups))?.id).toBe('osm:way/9');
  const down: Lookups = { search: async () => { throw new Error('down'); }, around: async () => { throw new Error('down'); } };
  expect(await stationAt(place({ name: 'Space Age Travel Center', kind: 'amenity=fuel' }), down)).toBeNull();
});

describe('an address that is a station', () => {
  const withAddress = (s: StationView): StationView => ({ ...s, addressMatch: true });
  const lookups = (results: StationView[]): Lookups & { searched: string[] } => {
    const searched: string[] = [];
    return { searched, search: async (q) => { searched.push(q); return results; }, around: async () => [] };
  };
  const address = place({ kind: 'building=commercial', address: true, street: '4140 Southeast Harrison Street' });

  test('opens the station at exactly that address, asking by the address', async () => {
    const l = lookups([withAddress(station(1, 'Space Age', 30))]);
    expect((await stationAt(address, l))?.id).toBe('osm:way/1');
    expect(l.searched[0]).toBe('4140 Southeast Harrison Street'); // the town comes from where it is, not the place search's postal town
  });

  test('car and truck pumps at one address: the named one, then the nearest', async () => {
    expect((await stationAt(address, lookups([withAddress(station(1, 'Gas station', 5)), withAddress(station(2, 'Space Age', 60))])))?.id).toBe('osm:way/2');
    expect((await stationAt(address, lookups([withAddress(station(1, 'Gas station', 50)), withAddress(station(2, 'Gas station', 5))])))?.id).toBe('osm:way/2');
  });

  test('two different businesses at one address, or the same address in a far town, keep the pin', async () => {
    expect(await stationAt(address, lookups([withAddress(station(1, 'Space Age', 5)), withAddress(station(2, 'Shell', 10))]))).toBeNull();
    expect(await stationAt(address, lookups([withAddress(station(1, 'Space Age', ADDRESS_MATCH_M + 500))]))).toBeNull();
  });

  test('a neighbouring address near a station keeps the pin', async () => {
    expect(await stationAt(address, lookups([station(1, 'Space Age', 20)]))).toBeNull(); // found by name words, not the address
  });
});
