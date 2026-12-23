import type { StationView } from '@openfumes/scorer/views';
import { getStations, searchStations } from '../api/client.js';
import type { Place } from '../api/geocode.js';
import { distanceM } from '../position.js';

/**
 * A place whose name names a station counts as that station this far away, at most. The place search often gives the middle
 * of the whole lot, and a big truck stop is a few hundred metres across.
 */
export const NAME_MATCH_M = 400;
/** A fuel station or highway services with no name to go by counts as the one station this close to it, if there is only one */
export const KIND_MATCH_M = 150;

/** As the server compares names: lower case, no accents or punctuation */
const normalize = (text: string) =>
  text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Words that say what kind of place it is rather than which one. The same list as the server's (apps/scorer/src/search.ts). */
const GENERIC = new Set([
  'travel', 'center', 'centre', 'centers', 'plaza', 'truck', 'trucks', 'stop', 'stops', 'truckstop', 'gas', 'station', 'fuel',
  'fuels', 'service', 'services', 'auto', 'and', 'the', 'of', 'mart', 'market', 'shop', 'store', 'food', 'express', 'inc', 'llc',
]);

/** The words of a name that pick it out, or all of them when every word is generic */
export function distinctWords(text: string): string[] {
  const words = normalize(text).split(' ').filter(Boolean);
  const distinct = words.filter((w) => !GENERIC.has(w));
  return distinct.length > 0 ? distinct : words;
}

/** Whether a station's own name or brand has every word that picks out the place's name. An address does not count. */
export function namesMatch(placeName: string, station: Pick<StationView, 'name' | 'brand'>): boolean {
  const text = ` ${normalize([station.name, station.brand].filter(Boolean).join(' '))}`;
  return distinctWords(placeName).every((w) => text.includes(` ${w}`));
}

/** Places that are never one station: towns, regions, roads, addresses */
function isArea(place: Place): boolean {
  const key = place.kind?.split('=')[0];
  return key === 'place' || key === 'boundary' || (key === 'highway' && !/^highway=(services|rest_area)$/.test(place.kind ?? ''));
}

const isFuelPlace = (place: Place) => /^(amenity=fuel|highway=services)$/.test(place.kind ?? '');

export interface Lookups {
  search: (name: string, near: Place['at']) => Promise<StationView[]>;
  around: (at: Place['at']) => Promise<StationView[]>;
}

const live: Lookups = {
  search: async (name, near) => (await searchStations(name, near)).data,
  around: async ([lon, lat]) => (await getStations([lon - 0.004, lat - 0.003, lon + 0.004, lat + 0.003])).data,
};

/** A station at exactly this address counts as the place this far away at most, which settles a town the address leaves out */
export const ADDRESS_MATCH_M = 2000;

/**
 * Of the stations at one address, the one it stands for: the named one, then the nearest. Two businesses with different
 * names at one address are not clearly either.
 */
export function oneBusiness(atAddress: StationView[], from: Place['at']): StationView | null {
  const named = atAddress.filter((s) => s.name !== 'Gas station');
  if (new Set(named.map((s) => s.name.toLowerCase())).size > 1) return null;
  const pool = named.length > 0 ? named : atAddress;
  return [...pool].sort((a, b) => distanceM(from, [a.lon, a.lat]) - distanceM(from, [b.lon, b.lat]))[0] ?? null;
}

/**
 * The station a place found by search stands for, or null when it is not clearly one. Its address may be exactly a
 * station's (see `oneBusiness` for more than one); or its name must name a station close
 * by (the nearest such one wins, so a truck stop drawn as car and truck pumps opens by its name); or, with no name to go
 * by, it must be a fuel station or highway services with exactly one station close by. A town, an address or another
 * business beside a station is not one. Asks this app's own server only.
 */
export async function stationAt(place: Place, lookups: Lookups = live): Promise<StationView | null> {
  // An address that is exactly a station's: the station, from the server's list of all of them.
  if (place.street) {
    const atAddress = (await lookups.search(place.street, place.at).catch(() => []))
      .filter((s) => s.addressMatch && distanceM(place.at, [s.lon, s.lat]) <= ADDRESS_MATCH_M);
    const station = oneBusiness(atAddress, place.at);
    if (station) return station;
  }
  // A street address without a name of its own is not a station, whatever is next door.
  if (isArea(place) || (place.address && !place.name && !isFuelPlace(place))) return null;
  const away = (s: StationView) => distanceM(place.at, [s.lon, s.lat]);
  if (place.name) {
    // Only the words that pick it out, so a server that wants every word still finds "Space Age" for "Space Age Travel Center"
    const named = (await lookups.search(distinctWords(place.name).join(' '), place.at).catch(() => []))
      .filter((s) => namesMatch(place.name!, s) && away(s) <= NAME_MATCH_M)
      .sort((a, b) => away(a) - away(b));
    if (named[0]) return named[0];
  }
  if (!isFuelPlace(place)) return null;
  const close = (await lookups.around(place.at).catch(() => [])).filter((s) => away(s) <= KIND_MATCH_M);
  return close.length === 1 ? close[0]! : null;
}
