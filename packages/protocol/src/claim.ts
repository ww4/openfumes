import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_CLAIM } from './kinds.js';
import { fail, hex64, one, parseEvent, sats } from './tags.js';
import { isStationId, type Result, type StationId } from './types.js';

/** A pledge won by a report. */
export interface Claim {
  pledgeId: string;
  reportId: string;
  pledger: string;
  reporter: string;
  stationId: StationId;
  sats: number;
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
      ['e', c.reportId, '', 'report'],
      ['p', c.pledger, '', 'pledger'],
      ['p', c.reporter, '', 'reporter'],
      ['station', c.stationId],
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
    const stationId = one(event, 'station');
    if (!isStationId(stationId)) fail('bad station id');
    one(event, 'rules');
    return {
      id: event.id,
      createdAt: event.created_at,
      pledgeId: marked('e', 'pledge'),
      reportId: marked('e', 'report'),
      pledger: marked('p', 'pledger'),
      reporter: marked('p', 'reporter'),
      stationId,
      sats: sats(event),
    };
  });
}
