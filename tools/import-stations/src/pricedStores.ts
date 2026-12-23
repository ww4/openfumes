import type { PricedStore } from '@openfumes/scoring';
import { round, type AtpFeature } from './chainStops.js';
import { STATE_REGION } from './regions.js';

// Which of All The Places' store lists are of chains that post each store's prices online, and the address of each store's
// page. Truck stops get theirs from chain-stops.ndjson. docs/price-pages.md

export const PRICED_LISTS = ['sams_club', 'seven_eleven_ca_us', 'caseys_general_store_us', 'kwik_trip', 'race_trac_us', 'maverik', 'eg_america_us'] as const;
type PricedList = (typeof PRICED_LISTS)[number];

export const MAVERIK_SITEMAP = 'https://locations.maverik.com/sitemap.xml';

/** The names EG America's stores go by, with the list and the website of each */
const EG: Record<string, [list: string, site: string]> = {
  'Cumberland Farms': ['cumberland_farms', 'www.cumberlandfarms.com'],
  'Turkey Hill': ['turkey_hill', 'www.turkeyhillcstores.com'],
  'Kwik Shop': ['kwik_shop', 'www.kwikshop.com'],
  "Loaf 'N Jug": ['loaf_n_jug', 'www.loafnjug.com'],
  'Quik Stop': ['quik_stop', 'www.quikstop.com'],
  Fastrac: ['fastrac', 'www.fastraccafe.com'],
  Certified: ['certified', 'www.certifiedoil.com'],
  Sprint: ['sprint', 'www.sprintcstores.com'],
};

/** Words as they are in a web address: `St. Mary's` is `st-marys` */
const slug = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The same as EG America writes it, which leaves a dash for a full stop at the end: `320 N. Furnace St.` is
 * `320-n-furnace-st-`. Null for other punctuation, where the address cannot be told. Checked against 64 of its addresses.
 */
const egSlug = (text: string | null | undefined) => (text && !/[^\w\s.-]/.test(text) ? text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') : null);

/** The stores with gas on a list, each with the page that has its prices. */
export function pricedStores(list: PricedList, features: readonly AtpFeature[], maverikSitemap = ''): PricedStore[] {
  const maverik = list === 'maverik' ? maverikPages(maverikSitemap) : null;
  const seen = new Set<string>();
  return features.flatMap(({ geometry, properties: p }) => {
    const [lon, lat] = geometry?.type === 'Point' ? geometry.coordinates : [];
    const state = (p['addr:state'] ?? '').toLowerCase();
    if (lon === undefined || lat === undefined || p.amenity !== 'fuel' || !STATE_REGION[state.toUpperCase()] || (p['addr:country'] && p['addr:country'] !== 'US')) return [];
    const city = slug(p['addr:city']);
    const street = slug(p['addr:street_address']);
    const place = { lat: round(lat), lon: round(lon) };
    let store: { list: string; url: string } | null = null;
    if (list === 'sams_club') {
      const club = /^(\d+)_fuel$/.exec(p.ref ?? '')?.[1];
      if (club && city) store = { list, url: `https://www.samsclub.com/club/${club}-${city}-${state}/fuel-center` };
    } else if (list === 'maverik') {
      const url = maverik!.get(pageKey(state, city, street));
      if (url) store = { list, url };
    } else if (list === 'eg_america_us') {
      const eg = EG[p.name || p.brand || ''];
      const [town, road] = [egSlug(p['addr:city']), egSlug(p['addr:street_address'])];
      if (eg && town && road) store = { list: eg[0], url: `https://${eg[1]}/stores-directory/${state}/${town}/${road}/` };
    } else if (p.website && /^https:\/\//.test(p.website)) {
      store = { list, url: p.website };
    }
    if (!store || seen.has(store.url)) return [];
    seen.add(store.url);
    return [{ ...store, ...place }];
  });
}

const pageKey = (state: string, city: string, street: string) => `${state}/${city}/${/^\d+/.exec(street)?.[0] ?? street}`;

/**
 * Maverik's store pages by state, town and house number, since the rest of a street is written in several ways. Two stores
 * that share all three are left out.
 */
function maverikPages(sitemap: string): Map<string, string> {
  const pages = new Map<string, string>();
  const twice = new Set<string>();
  for (const [, url, state, city, street] of sitemap.matchAll(/<loc>(https:\/\/locations\.maverik\.com\/([a-z]{2})\/([a-z0-9-]+)\/([a-z0-9-]+))<\/loc>/g)) {
    const key = pageKey(state!, city!, street!);
    if (pages.has(key)) twice.add(key);
    pages.set(key, url!);
  }
  for (const key of twice) pages.delete(key);
  return pages;
}
