import type { Event, EventTemplate } from 'nostr-tools/pure';
import { fuelWord } from './describe.js';
import { KIND_DELETION, KIND_PLEDGE } from './kinds.js';
import { stationGeohash } from './report.js';
import { fail, geohashTag, hex64, integer, one, parseEvent, sats, stationOf, stationTags, topicTag } from './tags.js';
import { isFuel, type Fuel, type Result, type StationId } from './types.js';

/**
 * What a pledge can be for besides a price: `trucks` is the driver whose answer settles whether semi trucks can fill up
 * at the station, the second one to agree (kind 3667).
 */
export const PLEDGE_FACILITIES = ['trucks'] as const;
export type PledgeFacility = (typeof PLEDGE_FACILITIES)[number];

export const isPledgeFacility = (s: string | undefined): s is PledgeFacility => (PLEDGE_FACILITIES as readonly (string | undefined)[]).includes(s);

/**
 * A promise to pay the first person who reports a price at a station, or, with `facility`, the person whose answer
 * settles that question about it.
 */
export interface Pledge {
  id: string;
  pubkey: string;
  createdAt: number;
  stationId: StationId;
  geohash: string;
  /** Public key of the one scorer that may say who won it */
  scorer: string;
  /** The fuel that must be reported, or null for any. Always null when the pledge is for a facility. */
  fuel: Fuel | null;
  /** When set, the pledge is for settling this question rather than for a price. Left out for a price. */
  facility?: PledgeFacility;
  sats: number;
  expiresAt: number;
  note: string;
}

export function buildPledgeTemplate(input: {
  stationId: StationId;
  lat: number;
  lon: number;
  scorer: string;
  fuel: Fuel | null;
  /** For settling a question about the station instead of a price. Then `fuel` must be null. */
  facility?: PledgeFacility | null | undefined;
  sats: number;
  expiresAt: number;
  createdAt: number;
  note?: string | undefined;
  /** When given, the event also says in words what it offers, for apps that do not know this kind */
  stationName?: string | undefined;
}): EventTemplate {
  if (input.facility && input.fuel) throw new Error('A pledge is for a price or for a facility, not both');
  const what = input.facility === 'trucks'
    ? `${input.sats} sats for the driver who settles whether semi trucks can fill up at ${input.stationName}`
    : `${input.sats} sats for the first ${input.fuel ? fuelWord(input.fuel) : 'fuel'} price at ${input.stationName}`;
  return {
    kind: KIND_PLEDGE,
    created_at: input.createdAt,
    content: input.note ?? '',
    tags: [
      ...stationTags(input.stationId),
      ['g', stationGeohash(input.lat, input.lon)],
      ['p', input.scorer, '', 'scorer'],
      ...(input.fuel ? [['fuel', input.fuel]] : []),
      ...(input.facility ? [['for', input.facility]] : []),
      ['amount', String(input.sats)],
      ['expires_at', String(input.expiresAt)],
      topicTag,
      ...(input.stationName ? [['alt', what]] : []),
    ],
  };
}

/** Checks the shape only. Limits on the amount and lifetime are scoring rules. */
export function parsePledge(event: Event): Result<Pledge> {
  return parseEvent(event, KIND_PLEDGE, () => {
    const stationId = stationOf(event);
    const fuel = event.tags.some((t) => t[0] === 'fuel') ? one(event, 'fuel') : null;
    if (fuel !== null && !isFuel(fuel)) fail('unknown fuel');
    const facility = event.tags.some((t) => t[0] === 'for') ? one(event, 'for') : null;
    if (facility !== null && !isPledgeFacility(facility)) fail('unknown thing to settle');
    if (facility !== null && fuel !== null) fail('both a fuel and a facility');
    return {
      id: event.id,
      pubkey: event.pubkey,
      createdAt: event.created_at,
      stationId,
      geohash: geohashTag(event),
      scorer: hex64(one(event, 'p'), 'scorer'),
      fuel,
      ...(facility !== null ? { facility } : {}),
      sats: sats(event),
      expiresAt: integer(one(event, 'expires_at'), 'expires_at'),
      note: event.content,
    };
  });
}

/** The events a NIP-09 deletion asks to remove. Whether its author may is for the caller to check. */
export function parseDeletion(event: Event): Result<{ pubkey: string; ids: string[] }> {
  return parseEvent(event, KIND_DELETION, () => ({
    pubkey: event.pubkey,
    ids: event.tags.flatMap(([name, id]) => (name === 'e' && id && /^[0-9a-f]{64}$/.test(id) ? [id] : [])),
  }));
}
