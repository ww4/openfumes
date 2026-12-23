import type { ChainStop, PricedStore } from '@openfumes/scoring';
import { STATE_REGION } from './regions.js';

// Which of All The Places' store lists are truck stops, and which stores on them. https://www.alltheplaces.xyz (CC0)
// Lists from chains that are all truck stops are taken whole. From chains with both, only the stores the list marks as
// having what trucks need. The truck scale list names the truck stop each scale stands at.

type Properties = Record<string, string | null | undefined>;

export interface AtpFeature {
  geometry: { type: string; coordinates: number[] } | null;
  properties: Properties;
}

interface List {
  /** The list's name in All The Places */
  list: string;
  /** Whose list it is, as people say it */
  chain: string;
  /** Which stores on it are truck stops */
  trucks: (p: Properties) => boolean;
}

const fuel = (p: Properties) => p.amenity === 'fuel' || p.highway === 'services';

/** In the order they win in when two name the same place: chains' own lists first, truck scales last. */
export const LISTS: readonly List[] = [
  { list: 'pilot_flying_j', chain: 'Pilot Flying J', trucks: fuel },
  { list: 'loves_us', chain: "Love's", trucks: (p) => p.hgv === 'yes' || p.highway === 'services' },
  { list: 'travelcenters_of_america_us', chain: 'TravelCenters of America', trucks: fuel },
  { list: 'road_ranger_us', chain: 'Road Ranger', trucks: fuel },
  { list: 'roadys_us', chain: "Roady's", trucks: fuel },
  { list: 'kwik_trip', chain: 'Kwik Trip', trucks: (p) => p.shower === 'yes' },
  { list: 'maverik', chain: 'Maverik', trucks: (p) => p.hgv === 'yes' },
  // DEF at the pump is sold where semis fill up.
  { list: 'speedway_us', chain: 'Speedway', trucks: (p) => p['fuel:adblue'] === 'yes' },
  { list: 'race_trac_us', chain: 'RaceTrac', trucks: (p) => p.hgv === 'yes' },
  { list: 'seven_eleven_ca_us', chain: '7-Eleven', trucks: (p) => p['fuel:adblue'] === 'yes' },
  { list: 'sheetz', chain: 'Sheetz', trucks: (p) => p['fuel:HGV_diesel'] === 'yes' },
  { list: 'thorntons_us', chain: 'Thorntons', trucks: (p) => p.shower === 'yes' },
  // A certified truck scale, at a truck stop. Some are marked as closed for now.
  { list: 'cat_scale_ca_us', chain: 'CAT Scale', trucks: (p) => !/closed/i.test(p.located_in ?? '') && !/closed/i.test(p.name ?? '') },
];

/** The truck stops on one list. Stores outside the 50 states and DC, or without a place, are left out. */
export function chainStops(list: List, features: readonly AtpFeature[]): ChainStop[] {
  return features.flatMap(({ geometry, properties: p }) => {
    if (geometry?.type !== 'Point' || !list.trucks(p)) return [];
    const [lon, lat] = geometry.coordinates;
    const state = (p['addr:state'] ?? '').toUpperCase();
    const region = STATE_REGION[state];
    if (lon === undefined || lat === undefined || !region || (p['addr:country'] && p['addr:country'] !== 'US') || !p.ref) return [];
    const scale = list.list === 'cat_scale_ca_us';
    // A scale is listed under the truck stop it stands at, such as `Pilot Travel Center #123`.
    const host = scale ? (p.located_in ?? '').replace(/\s*#\s*\d+\s*$/, '').trim() || null : null;
    const name = scale ? host ?? 'Truck stop' : p.name || p.brand || list.chain;
    const street = p['addr:street_address'];
    const city = p['addr:city'];
    const address = [street, city].filter(Boolean).join(', ');
    const url = scale ? p['located_in:website'] : p.website;
    return [{
      list: list.list, ref: String(p.ref), chain: list.chain, name, brand: scale ? host : p.brand || list.chain,
      ...(scale && host && { names: [host] }),
      lat: round(lat), lon: round(lon), region,
      ...(address && { address }), ...(p.phone && { phone: p.phone }), ...(url && /^https:\/\//.test(url) && { url }),
    }];
  });
}

/** The gas stations on the list of Sam's Club, each with the club's fuel center page, which has its prices. */
export function samsClubFuel(features: readonly AtpFeature[]): PricedStore[] {
  return features.flatMap(({ geometry, properties: p }) => {
    const club = /^(\d+)_fuel$/.exec(p.ref ?? '')?.[1];
    const state = (p['addr:state'] ?? '').toLowerCase();
    const city = (p['addr:city'] ?? '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (geometry?.type !== 'Point' || p.amenity !== 'fuel' || !club || !city || !STATE_REGION[state.toUpperCase()]) return [];
    const [lon, lat] = geometry.coordinates;
    if (lon === undefined || lat === undefined) return [];
    return [{ list: 'sams_club', ref: club, lat: round(lat), lon: round(lon), url: `https://www.samsclub.com/club/${club}-${city}-${state}/fuel-center` }];
  });
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
