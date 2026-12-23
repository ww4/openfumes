import type { Event, EventTemplate } from 'nostr-tools/pure';
import { readUnits, unitTags } from './country.js';
import { KIND_STATION_PRICE, OLD_KINDS } from './kinds.js';
import { formatMills, parseMills } from './money.js';
import { fail, geohashTag, hex64, integer, one, parseEvent, stationTags, toStationId } from './tags.js';
import { isFuel, isStationId, PRICE_EVIDENCE, type CurrentPrice, type PumpMismatch, type Result, type StationState } from './types.js';

export function buildStationPriceTemplate(s: StationState, createdAt: number, rules: string): EventTemplate {
  return {
    kind: KIND_STATION_PRICE,
    created_at: createdAt,
    content: '',
    tags: [
      ['d', stationTags(s.stationId)[0]![1]!],
      ...stationTags(s.stationId),
      ['g', s.geohash],
      ...s.prices.map((p) => [
        'price', p.fuel, formatMills(p.mills), p.payment, p.status, String(p.observedAt), p.reportId, ...(p.evidence ? [p.evidence] : []),
      ]),
      ...s.pumps.map((p) => ['pump', p.fuel, formatMills(p.pumpMills), p.payment, formatMills(p.paidMills), String(p.observedAt), String(p.people)]),
      ...unitTags(s),
      ['rules', rules],
    ],
  };
}

/** The event does not carry the reporter or the report's time: `reporter` is '' and `createdAt` is the event's. */
export function parseStationPrice(event: Event): Result<StationState> {
  return parseEvent(event, KIND_STATION_PRICE, () => {
    const d = one(event, 'd');
    const stationId = OLD_KINDS[event.kind] ? d : toStationId(d);
    if (!isStationId(stationId)) fail('bad station id');
    one(event, 'rules');
    const prices = event.tags
      .filter((t) => t[0] === 'price')
      .map((t) => parsePriceTag(t, event.created_at));
    return { stationId, geohash: geohashTag(event), ...readUnits(event), prices, pumps: event.tags.filter((t) => t[0] === 'pump').map(parsePumpTag) };
  });
}

function parsePriceTag(tag: string[], createdAt: number): CurrentPrice {
  const [, fuel, amount, payment, status, observedAt, reportId, from] = tag;
  if (!isFuel(fuel)) fail('unknown fuel');
  if (payment !== 'credit' && payment !== 'cash') fail('unknown payment type');
  if (status !== 'reported' && status !== 'confirmed') fail('unknown status');
  const evidence = from === undefined ? undefined : (PRICE_EVIDENCE.find((e) => e === from) ?? fail('unknown evidence'));
  const mills = parseMills(amount ?? '');
  if (mills === null) fail('bad price amount');
  return {
    fuel, mills, payment, status, createdAt,
    observedAt: integer(observedAt, 'observed_at'),
    reportId: hex64(reportId, 'report id'),
    reporter: '',
    ...(evidence && { evidence }),
  };
}

function parsePumpTag(tag: string[]): PumpMismatch {
  const [, fuel, shown, payment, paid, observedAt, people] = tag;
  if (!isFuel(fuel)) fail('unknown fuel');
  if (payment !== 'credit' && payment !== 'cash') fail('unknown payment type');
  return {
    fuel,
    payment,
    pumpMills: parseMills(shown ?? '') ?? fail('bad pump amount'),
    paidMills: parseMills(paid ?? '') ?? fail('bad paid amount'),
    observedAt: integer(observedAt, 'observed_at'),
    people: integer(people, 'people'),
  };
}
