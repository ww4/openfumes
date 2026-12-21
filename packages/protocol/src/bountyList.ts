import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_BOUNTY_LIST } from './kinds.js';
import { fail, hex64, integer, one, parseEvent, toStationId, topicTag } from './tags.js';
import { isStationId, type Result, type StationId } from './types.js';

/**
 * A watch list with an automatic reward. Its owner pays the first driver to report a price at one of its stations after
 * the station has gone `afterS` without one: `startSats` on the first day, `dailySats` more each day after, never more
 * than `maxSats` for one station, and never more than `capSats` for the whole list in one calendar month (UTC).
 *
 * The list is addressable: a newer event with the same d tag replaces it, and one with no stations turns it off.
 */
export interface BountyList {
  id: string;
  pubkey: string;
  /** The d tag, which the owner's app picks and keeps */
  d: string;
  createdAt: number;
  /** Public key of the one scorer that may say who won */
  scorer: string;
  stations: StationId[];
  startSats: number;
  dailySats: number;
  maxSats: number;
  afterS: number;
  capSats: number;
  /** No reward counts from before this time, so that turning a list on does not start at stations' highest amount */
  since: number;
}

export type BountyListInput = Omit<BountyList, 'id' | 'pubkey'>;

/** `33669:<pubkey>:<d>`, the way NIP-01 names an addressable event */
export const bountyListAddress = (list: Pick<BountyList, 'pubkey' | 'd'>): string => `${KIND_BOUNTY_LIST}:${list.pubkey}:${list.d}`;

export function buildBountyListTemplate(input: BountyListInput): EventTemplate {
  const on = input.stations.length > 0;
  return {
    kind: KIND_BOUNTY_LIST,
    created_at: input.createdAt,
    content: '',
    tags: [
      ['d', input.d],
      ['p', input.scorer, '', 'scorer'],
      ...input.stations.map((id) => ['i', id.replace('/', ':')]),
      ...[...new Set(input.stations.map((id) => id.slice(0, id.indexOf(':'))))].map((k) => ['k', k]),
      ['amount', String(input.startSats)],
      ['daily', String(input.dailySats)],
      ['max', String(input.maxSats)],
      ['after', String(input.afterS)],
      ['cap', String(input.capSats)],
      ['since', String(input.since)],
      topicTag,
      [
        'alt',
        on
          ? `A reward of ${input.startSats} sats, rising ${input.dailySats} a day up to ${input.maxSats}, for a fuel price at any of ${input.stations.length} stations that have had none for ${Math.round(input.afterS / 86_400)} days`
          : 'A list of stations with rewards, now turned off',
      ],
    ],
  };
}

/** Checks the shape only. Limits are scoring rules. */
export function parseBountyList(event: Event): Result<BountyList> {
  return parseEvent(event, KIND_BOUNTY_LIST, () => {
    const d = one(event, 'd');
    if (d.length === 0 || d.length > 64) fail('d must be 1 to 64 characters');
    const stations = event.tags.filter((t) => t[0] === 'i').map(([, id]) => {
      const station = toStationId(id ?? '');
      return isStationId(station) ? station : fail('bad station id');
    });
    if (new Set(stations).size !== stations.length) fail('a station is listed twice');
    const number = (name: string) => integer(one(event, name), name);
    return {
      id: event.id,
      pubkey: event.pubkey,
      d,
      createdAt: event.created_at,
      scorer: hex64(one(event, 'p'), 'scorer'),
      stations,
      startSats: number('amount'),
      dailySats: number('daily'),
      maxSats: number('max'),
      afterS: number('after'),
      capSats: number('cap'),
      since: number('since'),
    };
  });
}

const DAY_S = 86_400;

/**
 * What a list pays at a station at time `at`, before its monthly cap, or 0. `lastPriceAt` is when the station's newest
 * price was reported, or null when it has none.
 */
export function bountyAt(list: Pick<BountyList, 'startSats' | 'dailySats' | 'maxSats' | 'afterS' | 'since'>, lastPriceAt: number | null, at: number): number {
  const from = Math.max(list.since, lastPriceAt === null ? 0 : lastPriceAt + list.afterS);
  if (at < from) return 0;
  return Math.min(list.maxSats, list.startSats + list.dailySats * Math.floor((at - from) / DAY_S));
}

/** The first moment of the calendar month (UTC) that `at` falls in */
export function monthStart(at: number): number {
  const d = new Date(at * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}
