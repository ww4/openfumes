import type { Event, EventTemplate } from 'nostr-tools/pure';
import { isChargerId, type ChargerId } from './charger.js';
import { KIND_CHARGE_REPORT } from './kinds.js';
import { formatMills, parseMills } from './money.js';
import { stationGeohash } from './report.js';
import { fail, geohashTag, integer, one, parseEvent } from './tags.js';
import type { Result } from './types.js';

/** A site can charge differently for its fast and its slow chargers. */
export const SPEEDS = ['fast', 'slow'] as const;
export type Speed = (typeof SPEEDS)[number];

export const COST_UNITS = ['kwh', 'minute', 'hour'] as const;
export type CostUnit = (typeof COST_UNITS)[number];

/** What a driver without a membership pays. Amounts are thousandths of a dollar. */
export type ChargeCost =
  | { unit: 'free' }
  | { unit: CostUnit; mills: number; /** Added once per charge */ session: number };

export interface ChargeReport {
  id: string;
  pubkey: string;
  createdAt: number;
  chargerId: ChargerId;
  geohash: string;
  speed: Speed;
  cost: ChargeCost;
  observedAt: number;
}

const UNIT_WORDS: Record<CostUnit, string> = { kwh: 'per kWh', minute: 'per minute', hour: 'per hour' };

/** A charging price in words, such as `$0.48 per kWh plus $1.00 to start`. */
export function describeCost(cost: ChargeCost): string {
  if (cost.unit === 'free') return 'free';
  const dollars = (mills: number) => `$${formatMills(mills).replace(/0$/, '')}`;
  return `${dollars(cost.mills)} ${UNIT_WORDS[cost.unit]}${cost.session > 0 ? ` plus ${dollars(cost.session)} to start` : ''}`;
}

export function buildChargeReportTemplate(input: {
  chargerId: ChargerId; lat: number; lon: number; speed: Speed; cost: ChargeCost; observedAt: number; createdAt: number; chargerName: string;
}): EventTemplate {
  const { cost } = input;
  return {
    kind: KIND_CHARGE_REPORT,
    created_at: input.createdAt,
    content: '',
    tags: [
      ['charger', input.chargerId],
      ['g', stationGeohash(input.lat, input.lon)],
      ['observed_at', String(input.observedAt)],
      ['speed', input.speed],
      ...(cost.unit === 'free' ? [['cost', 'free']] : [['cost', cost.unit, formatMills(cost.mills)]]),
      ...(cost.unit !== 'free' && cost.session > 0 ? [['cost', 'session', formatMills(cost.session)]] : []),
      ['currency', 'USD'],
      ['client', 'openfumes'],
      ['alt', `${input.speed === 'fast' ? 'Fast charging' : 'Charging'} at ${input.chargerName}: ${describeCost(cost)}`],
    ],
  };
}

export function parseChargeReport(event: Event): Result<ChargeReport> {
  return parseEvent(event, KIND_CHARGE_REPORT, () => {
    const chargerId = one(event, 'charger');
    if (!isChargerId(chargerId)) fail('bad charger id');
    if (one(event, 'currency') !== 'USD') fail('currency is not USD');
    const speedTag = one(event, 'speed');
    return {
      id: event.id,
      pubkey: event.pubkey,
      createdAt: event.created_at,
      chargerId,
      geohash: geohashTag(event),
      speed: SPEEDS.find((s) => s === speedTag) ?? fail('unknown speed'),
      cost: parseCost(event.tags.filter((t) => t[0] === 'cost')),
      observedAt: integer(one(event, 'observed_at'), 'observed_at'),
    };
  });
}

function parseCost(tags: string[][]): ChargeCost {
  const amount = (tag: string[]) => parseMills(tag[2] ?? '') || fail('bad cost amount');
  const [fees, bases] = [tags.filter((t) => t[1] === 'session'), tags.filter((t) => t[1] !== 'session')];
  const [base] = bases;
  if (!base || bases.length !== 1 || fees.length > 1) return fail('expected one cost, and at most one session fee');
  if (base[1] === 'free') return fees.length > 0 ? fail('free, but with a session fee') : { unit: 'free' };
  const unit = COST_UNITS.find((u) => u === base[1]) ?? fail('unknown cost unit');
  return { unit, mills: amount(base), session: fees[0] ? amount(fees[0]) : 0 };
}
