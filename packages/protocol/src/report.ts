import ngeohash from 'ngeohash';
import type { Event, EventTemplate } from 'nostr-tools/pure';
import { readUnits, unitsIn, unitTags, type Country } from './country.js';
import { describePrice } from './describe.js';
import { KIND_REPORT } from './kinds.js';
import { formatMills, parseMills } from './money.js';
import { passTag, readPass, type Pass } from './pass.js';
import { fail, geohashTag, integer, one, parseEvent, stationOf, stationTags, topicTag } from './tags.js';
import { isFuel, PRICE_EVIDENCE, type Fuel, type PriceEvidence, type PriceLine, type Report, type Result, type StationId } from './types.js';

export function stationGeohash(lat: number, lon: number): string {
  return ngeohash.encode(lat, lon, 6);
}

export function buildReportTemplate(input: {
  stationId: StationId;
  lat: number;
  lon: number;
  observedAt: number;
  createdAt: number;
  prices: PriceLine[];
  /** Where the station is, which decides the currency and unit. The United States when left out. */
  country?: Country | undefined;
  /** When given, the event also says in words what it reports, for apps that do not know this kind */
  stationName?: string | undefined;
  /** For an anonymous report, the pass for the key that will sign it */
  pass?: Pass | undefined;
}): EventTemplate {
  const country = input.country ?? 'US';
  return {
    kind: KIND_REPORT,
    created_at: input.createdAt,
    content: '',
    tags: [
      ...stationTags(input.stationId),
      ['g', stationGeohash(input.lat, input.lon)],
      ['observed_at', String(input.observedAt)],
      ...input.prices.map((p) => [
        'price',
        p.fuel,
        formatMills(p.mills),
        ...(p.payment === 'cash' ? ['cash'] : []),
      ]),
      ...unitTags(unitsIn(country)),
      ...evidenceTags(input.prices),
      ...input.prices.flatMap((p) => (p.evidence === 'receipt' && p.pumpMills !== undefined ? [['pump', p.fuel, formatMills(p.pumpMills)]] : [])),
      ...(input.pass ? [passTag(input.pass)] : []),
      ['client', 'openfumes'],
      topicTag,
      ...(input.stationName ? [['alt', `Fuel prices at ${input.stationName}: ${input.prices.map((p) => describePrice(p, country)).join(', ')}`]] : []),
    ],
  };
}

export function parseReport(event: Event): Result<Report> {
  return parseEvent(event, KIND_REPORT, () => {
    const stationId = stationOf(event);
    const units = readUnits(event);

    const evidence = parseEvidence(event);
    const pumps = parsePumps(event);
    const prices = event.tags.filter((t) => t[0] === 'price').map((tag): PriceLine => {
      const line = parsePriceTag(tag);
      const from = evidence.get(line.fuel);
      const pumpMills = pumps.get(line.fuel);
      return { ...line, ...(from && { evidence: from }), ...(pumpMills !== undefined && { pumpMills }) };
    });
    if (prices.length === 0) fail('no price tag');
    if (new Set(prices.map((p) => `${p.fuel} ${p.payment}`)).size !== prices.length) {
      fail('two prices for the same fuel and payment type');
    }
    if ([...evidence.keys()].some((fuel) => !prices.some((p) => p.fuel === fuel))) fail('evidence for a fuel without a price');
    if ([...pumps.keys()].some((fuel) => evidence.get(fuel) !== 'receipt')) fail('pump price without a receipt');

    const pass = readPass(event);
    return {
      id: event.id,
      pubkey: event.pubkey,
      createdAt: event.created_at,
      stationId,
      geohash: geohashTag(event),
      observedAt: integer(one(event, 'observed_at'), 'observed_at'),
      ...units,
      prices,
      ...(pass && { pass }),
    };
  });
}

/** One tag for each kind of evidence, naming the fuels it is for. */
function evidenceTags(prices: PriceLine[]): string[][] {
  const tags = PRICE_EVIDENCE.flatMap((source) => {
    const fuels = new Set(prices.filter((p) => p.evidence === source).map((p) => p.fuel));
    return fuels.size > 0 ? [['evidence', source, ...fuels]] : [];
  });
  return tags.length > 0 ? tags : [['evidence', 'none']];
}

function parseEvidence(event: Event): Map<Fuel, PriceEvidence> {
  const found = new Map<Fuel, PriceEvidence>();
  const tags = event.tags.filter((t) => t[0] === 'evidence');
  if (tags.length === 0) fail('no evidence tag');
  if (tags.length === 1 && tags[0]![1] === 'none') return found;
  for (const [, from, ...fuels] of tags) {
    const source = PRICE_EVIDENCE.find((s) => s === from) ?? fail('unknown evidence');
    if (fuels.length === 0) fail('evidence without a fuel');
    for (const fuel of fuels) {
      if (!isFuel(fuel)) fail('unknown fuel');
      if (found.has(fuel)) fail('evidence twice for one fuel');
      found.set(fuel, source);
    }
  }
  return found;
}

function parsePumps(event: Event): Map<Fuel, number> {
  const found = new Map<Fuel, number>();
  for (const [name, fuel, amount] of event.tags) {
    if (name !== 'pump') continue;
    if (!isFuel(fuel)) fail('unknown fuel');
    if (found.has(fuel)) fail('two pump prices for one fuel');
    found.set(fuel, parseMills(amount ?? '') ?? fail('bad pump amount'));
  }
  return found;
}

function parsePriceTag(tag: string[]): PriceLine {
  const [, fuel, amount, payment] = tag;
  if (!isFuel(fuel)) fail('unknown fuel');
  if (payment !== undefined && payment !== 'cash') fail('unknown payment type');
  const mills = parseMills(amount ?? '');
  if (mills === null) fail('bad price amount');
  return { fuel, mills, payment: payment ?? 'credit' };
}
