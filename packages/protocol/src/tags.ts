import { verifyEvent, type Event } from 'nostr-tools/pure';
import { isChargerId, type ChargerId } from './charger.js';
import { OLD_KINDS } from './kinds.js';
import { isStationId, type Result, type StationId } from './types.js';

/**
 * On everything a person sends. Relays can be searched by it, and other apps use the same kinds for other things, so this is
 * how our events are found again on relays that are not ours. Not needed for a report to count.
 */
export const TOPIC = 'openfumes';
export const topicTag = ['t', TOPIC];

/** Thrown by the readers below and turned into a failed Result by `parseEvent`. */
class ParseError extends Error {}

export function fail(message: string): never {
  throw new ParseError(message);
}

/** Check the signature and kind, which may be the number that events of this kind had before, then run `read`. Any `fail` inside it becomes `{ ok: false }`. */
export function parseEvent<T>(event: Event, kind: number, read: () => T): Result<T> {
  try {
    if (!verifyEvent(event)) fail('bad signature');
    if (event.kind !== kind && OLD_KINDS[event.kind] !== kind) fail(`kind is not ${kind}`);
    return { ok: true, value: read() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.message };
    throw e;
  }
}

/** The value of a tag that must appear exactly once. */
export function one(event: Event, name: string): string {
  const found = event.tags.filter((t) => t[0] === name);
  if (found.length !== 1) fail(`expected one ${name} tag, found ${found.length}`);
  return found[0]?.[1] ?? fail(`${name} tag has no value`);
}

export function integer(text: string | undefined, what: string): number {
  if (text === undefined || !/^(0|[1-9][0-9]{0,14})$/.test(text)) fail(`${what} is not a whole number`);
  return Number(text);
}

const GEOHASH = /^[0-9b-hjkmnp-z]{1,6}$/;

/**
 * The six-character geohash of the place. An event may also have shorter ones, the start of the same geohash, so that
 * relays can be asked for a larger area with one filter.
 */
export function geohashTag(event: Event): string {
  const all = event.tags.filter((t) => t[0] === 'g').map((t) => t[1] ?? '');
  if (all.some((g) => !GEOHASH.test(g))) fail('g is not a geohash of up to six characters');
  const full = all.filter((g) => g.length === 6);
  if (full.length !== 1) fail(`expected one six-character g tag, found ${full.length}`);
  if (all.some((g) => !full[0]!.startsWith(g))) fail('a shorter g is not the start of the six-character one');
  return full[0]!;
}

/** A 32-byte lowercase hex value: an event id or a public key. */
export function hex64(text: string | undefined, what: string): string {
  return text !== undefined && /^[0-9a-f]{64}$/.test(text) ? text : fail(`${what} is not 64 hex digits`);
}

/** The `amount` tag: a whole number of sats, at least one. */
export function sats(event: Event): number {
  return integer(one(event, 'amount'), 'amount') || fail('amount is zero');
}

/**
 * The station an event is about, the way NIP-73 names places in OpenStreetMap. Relays can be searched by `i`. The app
 * writes `osm:node/123` everywhere else, as OpenStreetMap's own addresses do. A truck stop from a chain's store list
 * that OpenStreetMap does not have yet is `atp:loves_us:382`, with `k` = `atp`.
 */
export function stationTags(id: StationId): string[][] {
  return [['i', id.replace('/', ':')], ['k', id.slice(0, id.indexOf(':'))]];
}

/** Until December 2026 the station was in a `station` tag, which relays cannot be searched by. */
export function stationOf(event: Event): StationId {
  const id = OLD_KINDS[event.kind] ? one(event, 'station') : toStationId(placeId(event, 'osm', 'atp'));
  return isStationId(id) ? id : fail('bad station id');
}

/** `osm:node/123` from the `osm:node:123` that events use, or '' when it is not written that way. The same for `atp:`. */
export const toStationId = (id: string): string => (id.includes('/') ? '' : id.replace(/^(osm|atp):(\w+):/, '$1:$2/'));

/** The charger an event is about, by its id in the US Department of Energy's list. */
export function chargerTags(id: ChargerId): string[][] {
  return [['i', id], ['k', 'afdc']];
}

export function chargerOf(event: Event): ChargerId {
  const id = OLD_KINDS[event.kind] ? one(event, 'charger') : placeId(event, 'afdc');
  return isChargerId(id) ? id : fail('bad charger id');
}

/** Whether an event is about a charger rather than a station */
export const isAboutCharger = (event: Event): boolean =>
  event.tags.some(([name, id]) => name === 'charger' || (name === 'i' && id?.startsWith('afdc:')));

function placeId(event: Event, ...lists: ('osm' | 'atp' | 'afdc')[]): string {
  const found = event.tags.filter(([name, id]) => name === 'i' && lists.some((list) => id?.startsWith(`${list}:`)));
  if (found.length !== 1) fail(`expected one i tag with an ${lists.join(' or ')} id, found ${found.length}`);
  return found[0]![1]!;
}

/** Whether the person agreed that what they say here may be added to OpenStreetMap. */
export function agreesToOsm(event: Event): boolean {
  return event.tags.some((t) => t[0] === 'contribute' && t[1] === 'osm');
}
