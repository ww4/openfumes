import type { LonLat, StationView } from '@openfumes/scorer/views';
import { config } from '../config.js';
import { unixNow } from '../format.js';
import { readCache, writeCache } from './cache.js';

export interface Place {
  label: string;
  at: LonLat;
  /** What the place search says it is, as OpenStreetMap's `key=value`, such as `amenity=fuel` or `place=city` */
  kind?: string;
  /** Its own name, without the town and state, when it has one */
  name?: string;
  /** Whether it is a street address with a house number */
  address?: boolean;
  /** Its house number and street, when it has a house number, as `4140 Southeast Harrison Street`. Where it is settles the town. */
  street?: string;
}

/** The United States and Canada, from Hawaii to Newfoundland and the Arctic islands */
const WHERE_STATIONS_ARE = '-180,15,-52,84';

/** Search for places by name on a Photon-compatible server. */
export async function findPlaces(text: string, signal?: AbortSignal): Promise<Place[]> {
  const query = new URLSearchParams({ q: text, limit: '5', lang: 'en', bbox: WHERE_STATIONS_ARE });
  const res = await fetch(`${config.geocoderUrl}?${query}`, { signal: signal ?? AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Place search answered ${res.status}`);
  const { features } = (await res.json()) as {
    features: { geometry: { coordinates: LonLat }; properties: Record<string, string | undefined> }[];
  };
  // "Louisville Kentucky" finds a temple of that name before the city. An address has a number in it.
  const isTown = (f: (typeof features)[number]) => (f.properties.osm_key === 'place' ? 0 : 1);
  if (!/\d/.test(text)) features.sort((a, b) => isTown(a) - isTown(b));
  return features.map(({ geometry, properties: p }) => {
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const parts = [p.name ?? street, p.name ? street : '', p.city, p.state].filter(Boolean);
    return {
      label: [...new Set(parts)].join(', '), at: geometry.coordinates,
      ...(p.osm_key && { kind: `${p.osm_key}=${p.osm_value ?? ''}` }), ...(p.name && { name: p.name }), ...(p.housenumber && { address: true }),
      ...(p.housenumber && p.street && { street: `${p.housenumber} ${p.street}` }),
    };
  });
}

/**
 * The street and town a station is on, or null if unknown. Only about a quarter of stations have an address in
 * OpenStreetMap, so this asks the place search what is at its position. Answers are kept.
 */
export async function findAddress({ id, lat, lon, address: known }: StationView): Promise<string | null> {
  if (known) return known;
  const key = `address ${id}`;
  const saved = await readCache<string | null>(key);
  if (saved) return saved.data;
  const url = `${config.geocoderUrl.replace(/\/api\/?$/, '/reverse')}?${new URLSearchParams({ lat: String(lat), lon: String(lon), lang: 'en' })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Place search answered ${res.status}`);
  const { features } = (await res.json()) as { features: { properties: Record<string, string | number | undefined> }[] };
  const p = features[0]?.properties;
  if (!p) return null;
  // What is nearest may be the building next door. Its street is right, but its number is not.
  const isStation = id === `osm:${{ N: 'node', W: 'way', R: 'relation' }[String(p.osm_type)]}/${p.osm_id}`;
  const street = p.osm_key === 'highway' ? p.name : [isStation ? p.housenumber : '', p.street].filter(Boolean).join(' ');
  const address = [street, p.city ?? p.county].filter(Boolean).join(', ') || null;
  await writeCache(key, { data: address, fetchedAt: unixNow() });
  return address;
}
