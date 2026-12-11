import type { Event, EventTemplate } from 'nostr-tools/pure';
import { FUEL_NAMES } from './describe.js';
import { KIND_DELETION, KIND_PLEDGE } from './kinds.js';
import { stationGeohash } from './report.js';
import { fail, geohashTag, hex64, integer, one, parseEvent, sats } from './tags.js';
import { isFuel, isStationId, type Fuel, type Result, type StationId } from './types.js';

/** A promise to pay the first person who reports a price at a station. */
export interface Pledge {
  id: string;
  pubkey: string;
  createdAt: number;
  stationId: StationId;
  geohash: string;
  /** Public key of the one scorer that may say who won it */
  scorer: string;
  /** The fuel that must be reported, or null for any */
  fuel: Fuel | null;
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
  sats: number;
  expiresAt: number;
  createdAt: number;
  note?: string | undefined;
  /** When given, the event also says in words what it offers, for apps that do not know this kind */
  stationName?: string | undefined;
}): EventTemplate {
  return {
    kind: KIND_PLEDGE,
    created_at: input.createdAt,
    content: input.note ?? '',
    tags: [
      ['station', input.stationId],
      ['g', stationGeohash(input.lat, input.lon)],
      ['p', input.scorer, '', 'scorer'],
      ...(input.fuel ? [['fuel', input.fuel]] : []),
      ['amount', String(input.sats)],
      ['expires_at', String(input.expiresAt)],
      ...(input.stationName
        ? [['alt', `${input.sats} sats for the first ${input.fuel ? FUEL_NAMES[input.fuel].toLowerCase() : 'fuel'} price at ${input.stationName}`]]
        : []),
    ],
  };
}

/** Checks the shape only. Limits on the amount and lifetime are scoring rules. */
export function parsePledge(event: Event): Result<Pledge> {
  return parseEvent(event, KIND_PLEDGE, () => {
    const stationId = one(event, 'station');
    if (!isStationId(stationId)) fail('bad station id');
    const fuel = event.tags.some((t) => t[0] === 'fuel') ? one(event, 'fuel') : null;
    if (fuel !== null && !isFuel(fuel)) fail('unknown fuel');
    return {
      id: event.id,
      pubkey: event.pubkey,
      createdAt: event.created_at,
      stationId,
      geohash: geohashTag(event),
      scorer: hex64(one(event, 'p'), 'scorer'),
      fuel,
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
