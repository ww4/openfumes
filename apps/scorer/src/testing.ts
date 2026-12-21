import { buildPledgeTemplate, buildReportTemplate, type Fuel, type PledgeFacility, type PublishedClaim, type PriceLine, type StationId } from '@openfumes/protocol';
import type { ReferenceLookup, ScoringContext, Station } from '@openfumes/scoring';
import type { Router } from './router.js';
import { finalizeEvent, generateSecretKey, type Event, type EventTemplate } from 'nostr-tools/pure';

// Shared by the tests.

export const NOW = 1796850000;
export const SCORER_PUBKEY = 'f'.repeat(64);

export const station = (id: StationId, lat = 38.5267, lon = -89.8419, more: Partial<Station> = {}): Station => ({
  id, name: `Station ${id}`, brand: null, lat, lon, region: 'PADD2', ...more,
});

const REFERENCE: Partial<Record<Fuel, number>> = { regular: 3000, midgrade: 3400, premium: 3800, diesel: 4000 };
export const reference: ReferenceLookup = (_region, fuel) => REFERENCE[fuel] ?? null;

export const context = (stations: Station[]): ScoringContext => ({
  stations: new Map(stations.map((s) => [s.id, s])),
  reference,
  scorerPubkey: SCORER_PUBKEY,
});

export const noRouter: Router = { credit: null, find: async () => { throw new Error('no router in this test'); } };

export const keys = { a: generateSecretKey(), b: generateSecretKey(), c: generateSecretKey() };

export function reportEvent(
  key: Uint8Array,
  opts: { stationId?: StationId; at?: number; mills?: number; prices?: PriceLine[] } = {},
): Event {
  const { stationId = 'osm:node/1', at = NOW, mills = 2899 } = opts;
  const event = finalizeEvent(
    buildReportTemplate({
      stationId, lat: 38.5267, lon: -89.8419, observedAt: at, createdAt: at,
      prices: opts.prices ?? [{ fuel: 'regular', mills, payment: 'credit' }],
    }),
    key,
  );
  return JSON.parse(JSON.stringify(event)); // as it arrives from a relay
}

export function recorder(): { published: EventTemplate[]; publish: (t: EventTemplate) => Promise<void> } {
  const published: EventTemplate[] = [];
  return { published, publish: async (t) => void published.push(t) };
}

export function pledgeEvent(
  key: Uint8Array,
  opts: { stationId?: StationId; at?: number; sats?: number; fuel?: Fuel | null; facility?: PledgeFacility; days?: number; scorer?: string } = {},
): Event {
  const { stationId = 'osm:node/1', at = NOW, sats = 500, fuel = null, facility = null, days = 7, scorer = SCORER_PUBKEY } = opts;
  const template = buildPledgeTemplate({ stationId, lat: 38.5267, lon: -89.8419, scorer, fuel, facility, sats, createdAt: at, expiresAt: at + days * 86_400 });
  return JSON.parse(JSON.stringify(finalizeEvent(template, key)));
}

/** A receipt as a Lightning provider would publish it once `payer` has paid the claim. */
export function zapReceipt(
  provider: Uint8Array,
  payer: Uint8Array,
  claim: Pick<PublishedClaim, 'id' | 'reporter' | 'sats'>,
  opts: { bolt11?: string | null; amountMsat?: number } = {},
): Event {
  const request = finalizeEvent(
    {
      kind: 9734, created_at: NOW, content: '',
      tags: [['relays', 'wss://relay.example'], ['amount', String(opts.amountMsat ?? claim.sats * 1000)], ['p', claim.reporter], ['e', claim.id]],
    },
    payer,
  );
  // 1 BTC is 100,000,000 sats, and the `n` in an invoice's amount stands for a billionth of a BTC.
  const bolt11 = opts.bolt11 === undefined ? `lnbc${claim.sats * 10}n1${'q'.repeat(60)}` : opts.bolt11;
  return finalizeEvent(
    {
      kind: 9735, created_at: NOW, content: '',
      tags: [['p', claim.reporter], ['e', claim.id], ...(bolt11 ? [['bolt11', bolt11]] : []), ['description', JSON.stringify(request)]],
    },
    provider,
  );
}
