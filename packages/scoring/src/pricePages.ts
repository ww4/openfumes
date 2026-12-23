import type { StationId } from '@openfumes/protocol';
import { Grid, main, nameWords, type ChainStop } from './chain.js';
import type { ChainListing, PricePage, Station } from './types.js';

interface PriceSite {
  chain: string;
  site: string;
  /** What the address of one store's page looks like, so that a home page or a search never passes for one */
  store: RegExp;
  /** What a station of the chain is called. By default, it has every word of `chain` in its name or brand. */
  named?: RegExp;
  /** How to find the prices on that page, when they are not in sight at once */
  kind?: PricePage['kind'];
}

const EG = /^\/stores-directory\/[a-z]{2}\/[a-z0-9-]+\/[a-z0-9-]+\/\d+$/;

/**
 * The chains whose own store pages show that store's prices. The app links to the page where no driver has reported a
 * price lately, and never reads it. Removing a line takes the links to that site away. docs/price-pages.md
 */
const PRICE_SITES: Record<string, PriceSite> = {
  pilot_flying_j: { chain: 'Pilot Flying J', site: 'pilotcompany.com', store: /^\/locations\/\d+$/ },
  loves_us: { chain: "Love's", site: 'loves.com', store: /^\/locations\/[a-z]{2}\/[^/]+\/[^/]+$/ },
  travelcenters_of_america_us: { chain: 'TA Petro', site: 'ta-petro.com', store: /^\/location\/[a-z]{2}\/[^/]+$/ },
  sams_club: { chain: "Sam's Club", site: 'samsclub.com', store: /^\/club\/\d+-[a-z0-9-]+\/fuel-center$/ },
  seven_eleven_ca_us: { chain: '7-Eleven', site: '7-eleven.com', store: /^\/locations\/[a-z]{2}\/[^/]+\/[^/]+-\d+$/, named: /7.?eleven/i },
  caseys_general_store_us: { chain: "Casey's", site: 'caseys.com', store: /^\/general-store\/[a-z]{2}-[^/]+\/[^/]+\/\d+$/ },
  kwik_trip: { chain: 'Kwik Trip', site: 'kwiktrip.com', store: /^\/locator\/store\?id=\d+$/, named: /kwik (trip|star)/i },
  race_trac_us: { chain: 'RaceTrac', site: 'racetrac.com', store: /^\/locations\/[^/]+\/[^/]+\/[^/]+$/ },
  maverik: { chain: 'Maverik', site: 'maverik.com', store: /^\/[a-z]{2}\/[a-z0-9-]+\/[a-z0-9-]+$/, named: /maveric?k/i },
  cumberland_farms: { chain: 'Cumberland Farms', site: 'cumberlandfarms.com', store: EG, kind: 'below' },
  turkey_hill: { chain: 'Turkey Hill', site: 'turkeyhillcstores.com', store: EG, kind: 'below' },
  kwik_shop: { chain: 'Kwik Shop', site: 'kwikshop.com', store: EG, named: /kwik shop/i, kind: 'below' },
  loaf_n_jug: { chain: "Loaf 'N Jug", site: 'loafnjug.com', store: EG, named: /loaf.*jug/i, kind: 'below' },
  quik_stop: { chain: 'Quik Stop', site: 'quikstop.com', store: EG, named: /quik stop/i, kind: 'below' },
  fastrac: { chain: 'Fastrac', site: 'fastraccafe.com', store: EG, kind: 'below' },
  certified: { chain: 'Certified', site: 'certifiedoil.com', store: EG, kind: 'below' },
  sprint: { chain: 'Sprint', site: 'sprintcstores.com', store: EG, kind: 'below' },
  getgo: { chain: 'GetGo', site: 'getgocafe.com', store: /^\/stores\/\d+$/ },
  wawa: { chain: 'Wawa', site: 'wawa.com', store: /^\/locations\/\d+$/ },
  enmarket: { chain: 'Enmarket', site: 'enmarket.com', store: /^\/enmarket-[0-9a-f]{12}$/ },
  parkers: { chain: "Parker's", site: 'parkerskitchen.com', store: /^\/locations\/parkers-[^/]+$/ },
  sapp_bros: { chain: 'Sapp Bros.', site: 'sappbros.net', store: /^\/location\/sapp-bros-[a-z-]+$/ },
  '24_7_travel': { chain: '24/7 Travel Stores', site: '24-7stores.com', store: /^\/locations\/[a-z-]+$/ },
};

/**
 * Chains whose station finder opens on a place in its address and lists the stations by how near they are. The place is
 * the station's own position, so that it comes first.
 */
const FINDERS: Record<string, { chain: string; site: string; page: string }> = {
  marathon: { chain: 'Marathon', site: 'marathonfuel.com', page: 'https://www.marathonfuel.com/stations' },
  arco: { chain: 'ARCO', site: 'arcorewards.com', page: 'https://www.arcorewards.com/arco/stations' },
};

/** Chains with one page for the prices of all their stations, by the brand in OpenStreetMap */
const ONE_PAGE: { brands: string[]; page: PricePage }[] = [
  { brands: ['road ranger'], page: { chain: 'Road Ranger', site: 'roadrangerusa.com', url: 'https://roadrangerusa.com/fuel-prices', kind: 'all' } },
  { brands: ['fast stop'], page: { chain: 'FAST STOP', site: 'efaststop.com', url: 'https://www.efaststop.com/fuel-finder', kind: 'all' } },
  { brands: ['murphy usa', 'murphy express'], page: { chain: 'Murphy USA', site: 'murphyusa.com', url: 'https://www.murphyusa.com/murphyusa/find-a-store', kind: 'pick' } },
  { brands: ["bj's wholesale club"], page: { chain: "BJ's", site: 'bjs.com', url: 'https://www.bjs.com/gas', kind: 'pick' } },
];

/** The website's name, without what only computers need */
const siteOf = (url: URL) => url.hostname.replace(/^(www|locations)\./, '');

/** The page with a store's prices, or null when its chain has none or the address is not that of one store. */
export function pricePageOf({ list, url }: Pick<ChainListing, 'list' | 'url'>): PricePage | null {
  const known = PRICE_SITES[list];
  if (!known || !url || !URL.canParse(url)) return null;
  const at = new URL(url);
  const path = at.pathname.replace(/\/$/, '');
  if (at.protocol !== 'https:' || siteOf(at) !== known.site || !known.store.test(path + at.search)) return null;
  return { chain: known.chain, site: known.site, url, ...(known.kind && { kind: known.kind }) };
}

/** Closer than this, a station under another name is the store too, unless that name is another chain's. */
const SAME_PUMPS_M = 100;
/** Chains that sell under their own name only, so a station with one of these names is never another chain's store */
const RIVALS = new Set(['pilot', 'flyingj', 'loves', 'ta', 'petro', 'speedway', 'quiktrip', 'racetrac', 'raceway', 'sheetz', 'wawa', 'thorntons', 'maverik', 'cefco', 'circle', 'costco', 'sams', 'murphy', 'kwik', 'buc', 'caseys', 'ranger', 'eleven']);

const wordsOf = (station: Pick<Station, 'name' | 'brand'>) => new Set([...nameWords(station.name), ...nameWords(station.brand)]);

/**
 * Whether a station that got a store's listing surely is that store. A listing goes to the nearest station within 300 m,
 * which is good enough to ask drivers about trucks, but not to say whose prices these are. The sign often has the name of
 * the gas, not of the store: many TAs are a Shell or a BP on the map.
 */
export function isSameStore(stop: Pick<ChainStop, 'chain' | 'brand'>, station: Pick<Station, 'name' | 'brand'>, metres: number): boolean {
  const theirs = wordsOf(station);
  if ([stop.chain, stop.brand].some((n) => nameWords(n).some((w) => theirs.has(w)))) return true;
  return metres <= SAME_PUMPS_M && ![...theirs].some((w) => RIVALS.has(w));
}

/** A store whose owner posts its prices online: from a chain's store list, or looked up by hand */
export type PricedStore = {
  /** A key of `PRICE_SITES` or `FINDERS`, or `own` for a station with a website of its own */
  list: string;
  /** The page with its prices. Left out for `FINDERS`, where it is made from the station's position. */
  url?: string;
  /** Whose page it is, for `own` */
  chain?: string;
  /** For `own`, when one page has the prices of several stations */
  kind?: 'all';
} & ({ station: StationId } | { lat: number; lon: number });

/** The list has the place of the store, and the pumps can be at the other end of its parking lot. */
const STORE_TO_PUMPS_M = 600;

function pageFor(store: PricedStore): PricePage | null {
  if (store.list !== 'own') return pricePageOf(store);
  if (!store.chain || !store.url || !/^https:/.test(store.url) || !URL.canParse(store.url)) return null;
  return { chain: store.chain, site: siteOf(new URL(store.url)), url: store.url, ...(store.kind && { kind: store.kind }) };
}

/** The chain's finder, opened on a station */
function finderPage(list: string, { lat, lon }: Station): PricePage | null {
  const finder = Object.hasOwn(FINDERS, list) ? FINDERS[list]! : null;
  return finder && { chain: finder.chain, site: finder.site, url: `${finder.page}?location_search_origin=${lat},${lon}&location_search_radius=5`, kind: 'first' };
}

/** What is wrong with an entry, for whoever wrote it by hand, or null. `addPricePages` leaves such an entry out. */
export function pricedStoreProblem(store: PricedStore): string | null {
  if (Object.hasOwn(FINDERS, store.list)) return store.url ? `${store.list} needs no url` : 'station' in store && store.station ? null : `${store.list} needs a station`;
  const own = store.list === 'own';
  if (!own && !Object.hasOwn(PRICE_SITES, store.list)) return `"${store.list}" is not a known list`;
  if (own && !store.chain) return 'an "own" page needs a chain, the name of its owner';
  if (!pageFor(store)) return own ? `${store.url} is not an https address` : `${store.url} is not the address of one store of ${store.list}`;
  if ('station' in store) return store.station ? null : 'the station is empty';
  if (own) return 'an "own" page needs a station';
  return Number.isFinite(store.lat) && Number.isFinite(store.lon) ? null : 'it needs a station, or lat and lon';
}

/**
 * Give stations the page where their own prices are posted. A store that a list has by its place goes to the nearest
 * station with the chain's name, and each station and each page is used once.
 */
export function addPricePages(stations: ReadonlyMap<StationId, Station>, stores: readonly PricedStore[]): { stations: Map<StationId, Station>; linked: number } {
  const out = new Map(stations);
  const here = (s: Station | undefined): s is Station => s !== undefined && s.gone === undefined;
  const now = new Map<StationId, StationId>();
  const grid = new Grid<Station>();
  for (const s of stations.values()) {
    for (const old of s.was ?? []) now.set(old, s.id);
    if (here(s)) grid.add(s);
  }
  let linked = 0;
  const link = (found: Station, pricePage: PricePage): boolean => {
    const station = main(out, found);
    if (station.pricePage) return false;
    out.set(station.id, { ...station, pricePage });
    linked++;
    return true;
  };

  const placed: { store: PricedStore; page: PricePage; site: Station; metres: number }[] = [];
  for (const store of stores) {
    if ('station' in store) {
      const station = stations.get(store.station) ?? stations.get(now.get(store.station) ?? store.station);
      const page = here(station) ? finderPage(store.list, main(out, station)) ?? pageFor(store) : null;
      if (here(station) && page) link(station, page);
      continue;
    }
    const page = pageFor(store);
    if (!page) continue;
    // An `own` page has no chain name to look for around a place, so without a station it goes nowhere.
    const known = PRICE_SITES[store.list];
    if (!known) continue;
    const { named } = known;
    const words = nameWords(page.chain);
    for (const { site, metres } of grid.near(store, STORE_TO_PUMPS_M)) {
      const theirs = wordsOf(site);
      if (named ? named.test(`${site.name} ${site.brand}`) : words.every((w) => theirs.has(w))) placed.push({ store, page, site, metres });
    }
  }
  const used = new Set<PricedStore>();
  for (const { store, page, site } of placed.sort((a, b) => a.metres - b.metres)) {
    if (!used.has(store) && link(site, page)) used.add(store);
  }

  for (const s of [...out.values()]) {
    const one = here(s) && !s.partOf && ONE_PAGE.find(({ brands }) => brands.includes(s.brand?.toLowerCase() ?? ''));
    if (one) link(s, one.page);
  }
  return { stations: out, linked };
}
