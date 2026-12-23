import type { StationId } from '@openfumes/protocol';
import { Grid, main, nameWords, type ChainStop } from './chain.js';
import type { ChainListing, PricePage, Station } from './types.js';

/**
 * The chains whose own store pages show that store's prices. The app links to the page where no driver has reported a
 * price lately, and never reads it. Removing a line takes the links to that site away. docs/price-pages.md
 */
const PRICE_SITES: Record<string, { chain: string; site: string; store: RegExp }> = {
  pilot_flying_j: { chain: 'Pilot Flying J', site: 'pilotcompany.com', store: /^\/locations\/\d+$/ },
  loves_us: { chain: "Love's", site: 'loves.com', store: /^\/locations\/[a-z]{2}\/[^/]+\/[^/]+$/ },
  travelcenters_of_america_us: { chain: 'TA Petro', site: 'ta-petro.com', store: /^\/location\/[a-z]{2}\/[^/]+$/ },
  sams_club: { chain: "Sam's Club", site: 'samsclub.com', store: /^\/club\/\d+-[a-z0-9-]+\/fuel-center$/ },
};

/** The page with a store's prices, or null when its chain has none or the address is not that of one store. */
export function pricePageOf({ list, url }: Pick<ChainListing, 'list' | 'url'>): PricePage | null {
  const known = PRICE_SITES[list];
  if (!known || !url || !URL.canParse(url)) return null;
  const { protocol, hostname, pathname } = new URL(url);
  const isStore = protocol === 'https:' && hostname.replace(/^www\./, '') === known.site && known.store.test(pathname.replace(/\/$/, ''));
  return isStore ? { chain: known.chain, site: known.site, url } : null;
}

/** Closer than this, a station under another name is the store too, unless that name is another chain's. */
const SAME_PUMPS_M = 100;
/** Chains that sell under their own name only, so a station with one of these names is never another chain's store */
const RIVALS = new Set(['pilot', 'flyingj', 'loves', 'ta', 'petro', 'speedway', 'quiktrip', 'racetrac', 'raceway', 'sheetz', 'wawa', 'thorntons', 'maverik', 'cefco', 'circle', 'costco', 'sams', 'murphy', 'kwik', 'buc', 'caseys', 'ranger', 'eleven']);

/**
 * Whether a station that got a store's listing surely is that store. A listing goes to the nearest station within 300 m,
 * which is good enough to ask drivers about trucks, but not to say whose prices these are. The sign often has the name of
 * the gas, not of the store: many TAs are a Shell or a BP on the map.
 */
export function isSameStore(stop: Pick<ChainStop, 'chain' | 'brand'>, station: Pick<Station, 'name' | 'brand'>, metres: number): boolean {
  const theirs = new Set([...nameWords(station.name), ...nameWords(station.brand)]);
  if ([stop.chain, stop.brand].some((n) => nameWords(n).some((w) => theirs.has(w)))) return true;
  return metres <= SAME_PUMPS_M && ![...theirs].some((w) => RIVALS.has(w));
}

/** A store whose chain posts its prices online, from the chain's store list in All The Places */
export interface PricedStore {
  list: string;
  ref: string;
  lat: number;
  lon: number;
  url: string;
}

/** The list has the place of the store, and the pumps can be at the other end of its parking lot. */
const STORE_TO_PUMPS_M = 600;

/** Give stations of a chain that is not about trucks the page with their prices. Only a station with the chain's name gets one. */
export function addPricePages(stations: ReadonlyMap<StationId, Station>, stores: readonly PricedStore[]): { stations: Map<StationId, Station>; linked: number } {
  const out = new Map(stations);
  const grid = new Grid<Station>();
  for (const s of stations.values()) if (s.gone === undefined) grid.add(s);
  let linked = 0;
  for (const store of stores) {
    const pricePage = pricePageOf(store);
    if (!pricePage) continue;
    const words = nameWords(pricePage.chain);
    const found = grid.near(store, STORE_TO_PUMPS_M).find(({ site }) => {
      const theirs = new Set([...nameWords(site.name), ...nameWords(site.brand)]);
      return words.every((w) => theirs.has(w));
    });
    if (!found) continue;
    const station = main(out, found.site);
    if (station.pricePage) continue;
    out.set(station.id, { ...station, pricePage });
    linked++;
  }
  return { stations: out, linked };
}
