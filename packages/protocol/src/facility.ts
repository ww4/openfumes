import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_FACILITIES } from './kinds.js';
import { stationGeohash } from './report.js';
import { agreesToOsm, fail, geohashTag, parseEvent, stationOf, stationTags, topicTag } from './tags.js';
import type { Result, StationId } from './types.js';

/**
 * What a station can have or be. Each fuel has a facility of the same name: whether the station sells it.
 * `propane` is filling a tank by the gallon. `propane_exchange`, swapping an empty tank for a full one, has no price. `trucks` is room for semis to get in, fill up and get out again. `payAtPump` has no
 * tag in OpenStreetMap, so it is only known from drivers.
 */
export const FACILITIES = [
  'trucks', 'regular', 'midgrade', 'premium', 'diesel', 'def', 'taxfree_diesel', 'ethanol_free', 'e85', 'unl88', 'kerosene', 'propane', 'propane_exchange',
  'open24', 'store', 'toilets', 'showers', 'air', 'carWash', 'atm', 'payAtPump', 'cards', 'cash', 'selfService',
] as const;
export type Facility = (typeof FACILITIES)[number];

/** Whether a station has each of them. What nobody knows is left out. */
export type Facilities = Partial<Record<Facility, boolean>>;

export function isFacility(s: string | undefined): s is Facility {
  return (FACILITIES as readonly (string | undefined)[]).includes(s);
}

/** What one person saw at a station. */
export interface FacilityReport {
  id: string;
  pubkey: string;
  createdAt: number;
  stationId: StationId;
  geohash: string;
  facilities: Facilities;
  /** Whether they agreed that OpenStreetMap gets their answers */
  forOsm: boolean;
}

export function buildFacilitiesTemplate(input: { stationId: StationId; lat: number; lon: number; facilities: Facilities; forOsm: boolean; createdAt: number }): EventTemplate {
  const answers = FACILITIES.flatMap((f) => (input.facilities[f] === undefined ? [] : [['facility', f, input.facilities[f] ? 'yes' : 'no']]));
  return {
    kind: KIND_FACILITIES,
    created_at: input.createdAt,
    content: '',
    tags: [
      ...stationTags(input.stationId),
      ['g', stationGeohash(input.lat, input.lon)],
      ...answers,
      ...(input.forOsm ? [['contribute', 'osm']] : []),
      ['client', 'openfumes'],
      topicTag,
      ['alt', `What a gas station has: ${answers.map(([, f, answer]) => `${f} ${answer}`).join(', ')}`],
    ],
  };
}

export function parseFacilities(event: Event): Result<FacilityReport> {
  return parseEvent(event, KIND_FACILITIES, () => {
    const stationId = stationOf(event);
    const facilities: Facilities = {};
    for (const [, facility, answer] of event.tags.filter((t) => t[0] === 'facility')) {
      if (!isFacility(facility)) fail(`unknown facility ${facility}`);
      if (answer !== 'yes' && answer !== 'no') fail(`${facility} is neither yes nor no`);
      if (facilities[facility] !== undefined) fail(`${facility} is there twice`);
      facilities[facility] = answer === 'yes';
    }
    if (Object.keys(facilities).length === 0) fail('no facility');
    return { id: event.id, pubkey: event.pubkey, createdAt: event.created_at, stationId, geohash: geohashTag(event), facilities, forOsm: agreesToOsm(event) };
  });
}
