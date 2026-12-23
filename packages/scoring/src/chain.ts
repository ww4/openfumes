import { UNNAMED, type StationId } from '@openfumes/protocol';
import { isSameStore, pricePageOf } from './pricePages.js';
import type { ChainListing, Station } from './types.js';

/**
 * Truck stops from the chains' own store lists, as All The Places collects them (https://www.alltheplaces.xyz, CC0).
 * Many truck stops are in OpenStreetMap without anything that says semis fill up there, and a few are not in it at all.
 * The lists fill that in until drivers confirm it, and nothing from them is ever sent to OpenStreetMap by itself.
 */
export interface ChainStop extends ChainListing {
  /** The store's name in the list */
  name: string;
  /** What the sign says, such as `Love's`, or for a CAT Scale the truck stop it stands at */
  brand: string | null;
  /** Other names the place goes by, which help to find it in OpenStreetMap */
  names?: string[];
  lat: number;
  lon: number;
  /** EIA petroleum district, such as `PADD2` */
  region: string;
  address?: string;
  phone?: string;
}

/** A station this close is the truck stop on the list. Store lists are often a little off. */
export const SAME_PLACE_M = 300;
/** Further than this, nothing is the same place. Between the two, only a station with the same name or brand is. */
export const NEAR_M = 1000;

const CELL = 0.01;

/**
 * Put the store lists into the station list. A station within 300 m gets the listing, and so does one with the same
 * name or brand within 1 km. Any other stop is added as a station of its own, whose id starts with `atp:`. Stops come
 * in the order they should win in, so a chain's own list goes before a list of truck scales at the same place.
 */
export function addChainStops(stations: ReadonlyMap<StationId, Station>, stops: readonly ChainStop[]): { stations: Map<StationId, Station>; attached: number; added: number } {
  const out = new Map(stations);
  const grid = new Grid<Station>();
  for (const s of stations.values()) if (s.gone === undefined) grid.add(s);
  const added = new Grid<Station>();
  let attached = 0;
  let addedCount = 0;
  for (const stop of stops) {
    const near = grid.near(stop, NEAR_M);
    const close = near.filter((n) => n.metres <= SAME_PLACE_M);
    const named = near.filter((n) => sameName(stop, n.site));
    // In OpenStreetMap a truck stop is often two stations, one for the car pumps and one for the truck pumps.
    const found = close.find((n) => main(out, n.site).facilities?.trucks === true) ?? close.find((n) => sameName(stop, n.site)) ?? close[0] ?? named[0];
    if (found) {
      const station = main(out, found.site);
      const listedAs = isUnnamedStation(station) && !station.listedAs ? { listedAs: { name: stop.name, from: stop.chain } } : {};
      // For finding it by address only, where OpenStreetMap has none
      const listedAddress = !station.address && !station.listedAddress && stop.address ? { listedAddress: stop.address } : {};
      if (!station.chain) {
        const pricePage = isSameStore(stop, station, found.metres) ? pricePageOf(stop) : null;
        out.set(station.id, { ...station, ...listedAs, ...listedAddress, chain: listing(stop), ...(pricePage && { pricePage }) });
        attached++;
      } else if (listedAs.listedAs || listedAddress.listedAddress) {
        out.set(station.id, { ...station, ...listedAs, ...listedAddress });
      }
      continue;
    }
    // Two lists can name the same stop, such as a chain's and the truck scales'.
    if (added.near(stop, SAME_PLACE_M).length > 0) continue;
    const id = chainStationId(stop);
    const pricePage = pricePageOf(stop);
    if (out.has(id)) continue;
    const station: Station = {
      id, name: stop.name, brand: stop.brand, lat: stop.lat, lon: stop.lon, region: stop.region, chain: listing(stop),
      ...(stop.address && { address: stop.address }), ...(stop.phone && { phone: stop.phone }), ...(pricePage && { pricePage }),
    };
    out.set(id, station);
    added.add(station);
    addedCount++;
  }
  return { stations: out, attached, added: addedCount };
}

/** The station that stands for a whole truck stop, when `s` is one of the parts it is drawn in */
export const main = (stations: ReadonlyMap<StationId, Station>, s: Station): Station => (s.partOf && stations.get(s.partOf)) || stations.get(s.id) || s;

/** OpenStreetMap has neither a name nor a brand for it */
export const isUnnamedStation = (s: Pick<Station, 'name' | 'brand'>): boolean => s.name === UNNAMED && s.brand === null;

/** `atp:loves_us/382`. Characters a store number should not have become `-`. */
export function chainStationId({ list, ref }: Pick<ChainListing, 'list' | 'ref'>): StationId {
  return `atp:${list}/${ref.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 64)}`;
}

function listing({ list, ref, chain, url }: ChainStop): ChainListing {
  return { list, ref, chain, ...(url && { url }) };
}

/** Words that say what a place is rather than whose it is */
const COMMON = new Set(['the', 'and', 'of', 'travel', 'center', 'centers', 'centre', 'stop', 'stops', 'plaza', 'truck', 'trucks', 'truckstop', 'fuel', 'fuels', 'gas', 'station', 'store', 'stores', 'country', 'express', 'mart', 'market', 'food', 'shop', 'oil', 'inc', 'llc', 'co', 'auto', 'service', 'services', 'stopping', 'petroleum', 'energy', 'cat', 'scale']);

/** The words of a name that say whose it is: `Love's Travel Stop` is `loves`. */
export function nameWords(text: string | null | undefined): string[] {
  return (text ?? '')
    .toLowerCase()
    .replace(/flying j/g, 'flyingj')
    .replace(/['’.]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !COMMON.has(w) && !/^\d+$/.test(w));
}

function sameName(stop: ChainStop, station: Station): boolean {
  const theirs = new Set([...nameWords(station.name), ...nameWords(station.brand)]);
  return [stop.chain, stop.brand, stop.name, ...(stop.names ?? [])].some((n) => nameWords(n).some((w) => theirs.has(w)));
}

/** Metres between two places, near enough for a few kilometres */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const x = (a.lon - b.lon) * 111_320 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const y = (a.lat - b.lat) * 110_540;
  return Math.hypot(x, y);
}

/** Finds what is near a place */
export class Grid<T extends { lat: number; lon: number }> {
  readonly #cells = new Map<string, T[]>();

  add(site: T): void {
    const key = `${Math.floor(site.lon / CELL)} ${Math.floor(site.lat / CELL)}`;
    const cell = this.#cells.get(key);
    if (cell) cell.push(site);
    else this.#cells.set(key, [site]);
  }

  /** Sites within `radius` metres, nearest first */
  near(at: { lat: number; lon: number }, radius: number): { site: T; metres: number }[] {
    const x = Math.floor(at.lon / CELL);
    const y = Math.floor(at.lat / CELL);
    const dy = Math.ceil(radius / (CELL * 110_540));
    const dx = Math.ceil(radius / (CELL * 111_320 * Math.max(Math.cos(at.lat * (Math.PI / 180)), 0.2)));
    const found: { site: T; metres: number }[] = [];
    for (let i = x - dx; i <= x + dx; i++) {
      for (let j = y - dy; j <= y + dy; j++) {
        for (const site of this.#cells.get(`${i} ${j}`) ?? []) {
          const m = metres(at, site);
          if (m <= radius) found.push({ site, metres: m });
        }
      }
    }
    return found.sort((a, b) => a.metres - b.metres);
  }
}
