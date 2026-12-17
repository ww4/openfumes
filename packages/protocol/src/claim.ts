import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_BOUNTY_LIST, KIND_CLAIM } from './kinds.js';
import { fail, hex64, one, parseEvent, sats, stationOf, stationTags } from './tags.js';
import type { Result, StationId } from './types.js';

/** A pledge won by a report. */
export interface Claim {
  /** For a reward from a list (kind 33669), an id that stands for that list's reward at the station until it is won */
  pledgeId: string;
  reportId: string;
  pledger: string;
  reporter: string;
  stationId: StationId;
  sats: number;
  /** The address of the list with automatic rewards it came from, `33669:<pubkey>:<d>`, if it did */
  list?: string;
}

export interface PublishedClaim extends Claim {
  id: string;
  createdAt: number;
}

export function buildClaimTemplate(c: Claim, createdAt: number, rules: string): EventTemplate {
  return {
    kind: KIND_CLAIM,
    created_at: createdAt,
    content: '',
    tags: [
      ['e', c.pledgeId, '', 'pledge'],
      ...(c.list ? [['a', c.list, '', 'list']] : []),
      ['e', c.reportId, '', 'report'],
      ['p', c.pledger, '', 'pledger'],
      ['p', c.reporter, '', 'reporter'],
      ...stationTags(c.stationId),
      ['amount', String(c.sats)],
      ['rules', rules],
    ],
  };
}

export function parseClaim(event: Event): Result<PublishedClaim> {
  return parseEvent(event, KIND_CLAIM, () => {
    const marked = (name: string, marker: string) => {
      const found = event.tags.filter((t) => t[0] === name && t[3] === marker);
      if (found.length !== 1) fail(`expected one ${marker}, found ${found.length}`);
      return hex64(found[0]?.[1], marker);
    };
    const stationId = stationOf(event);
    one(event, 'rules');
    const lists = event.tags.filter((t) => t[0] === 'a' && t[3] === 'list');
    if (lists.length > 1) fail('more than one list');
    const list = lists[0]?.[1];
    if (list !== undefined && !new RegExp(`^${KIND_BOUNTY_LIST}:[0-9a-f]{64}:.{1,64}$`).test(list)) fail('bad list address');
    const pledger = marked('p', 'pledger');
    return {
      id: event.id,
      createdAt: event.created_at,
      pledgeId: marked('e', 'pledge'),
      reportId: marked('e', 'report'),
      pledger,
      reporter: marked('p', 'reporter'),
      stationId,
      sats: sats(event),
      ...(list !== undefined ? { list } : {}),
    };
  });
}
