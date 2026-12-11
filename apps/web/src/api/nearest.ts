import type { Facility } from '@openfumes/protocol';
import type { ChargerView, LonLat, StationView } from '@openfumes/scorer/views';
import { distanceM } from '../position.js';
import { getChargers, getStations, type Bbox, type Cached, type ChargerFilter } from './client.js';

export interface NearbyStation {
  station: StationView;
  awayM: number;
}

/** Enough to choose from. With fewer, the search widens. */
const ENOUGH = 15;
const NEAR_DEGREES = 0.1;
const FAR_DEGREES = 0.4;

/** The stations around a point, nearest first: within a few miles, or about 25 miles where there are not many. */
export async function nearestStations(here: LonLat, has: readonly Facility[] = []): Promise<{ stations: NearbyStation[]; fetchedAt: number; fromCache: boolean }> {
  const { sites, ...rest } = await nearest(here, (bbox) => getStations(bbox, has));
  return { stations: sites.map(({ site, awayM }) => ({ station: site, awayM })), ...rest };
}

export interface NearbyCharger {
  site: ChargerView;
  awayM: number;
}

/** The chargers around a point that fit the driver's car, nearest first. */
export function nearestChargers(here: LonLat, filter: ChargerFilter): Promise<{ sites: NearbyCharger[]; fetchedAt: number; fromCache: boolean }> {
  return nearest(here, (bbox) => getChargers(bbox, filter));
}

async function nearest<T extends { lat: number; lon: number }>(here: LonLat, find: (bbox: Bbox) => Promise<Cached<T[]>>) {
  const [lon, lat] = here;
  const within = (reach: number) => find([lon - reach, lat - reach, lon + reach, lat + reach]);
  const near = await within(NEAR_DEGREES);
  // Offline, the wider area may not be saved when the smaller one is.
  const found = near.data.length >= ENOUGH ? near : await within(FAR_DEGREES).catch(() => near);
  const { data, fetchedAt, fromCache } = found;
  const sites = data
    .map((site) => ({ site, awayM: distanceM(here, [site.lon, site.lat]) }))
    .sort((a, b) => a.awayM - b.awayM);
  return { sites, fetchedAt, fromCache };
}
