import { readFileSync } from 'node:fs';
import type { Fuel } from '@openfumes/protocol';
import type { ReferenceLookup } from '@openfumes/scoring';
import type { Db } from './db.js';

export interface Reference {
  region: string;
  fuel: Fuel;
  /** Unix seconds from which this price is in effect */
  validFrom: number;
  mills: number;
}

// Series in EIA's weekly retail survey, checked against the live API on 2026-12-09.
const AREAS: Record<string, string> = {
  R1X: 'PADD1A', R1Y: 'PADD1B', R1Z: 'PADD1C', R20: 'PADD2', R30: 'PADD3', R40: 'PADD4', R50: 'PADD5',
};
const PRODUCTS: Record<string, Fuel> = { EPMR: 'regular', EPMM: 'midgrade', EPMP: 'premium', EPD2D: 'diesel' };
const SERIES_COUNT = Object.keys(AREAS).length * Object.keys(PRODUCTS).length;

/**
 * EIA dates a price on Monday and publishes it that evening, or a day later after a holiday. Waiting three days gives
 * the daily refresh time to store it before it takes effect.
 */
const EFFECT_DELAY_S = 3 * 86_400;

export function parseEiaResponse(json: unknown): Reference[] {
  const data = (json as { response?: { data?: Record<string, string | null>[] } }).response?.data;
  if (!Array.isArray(data)) throw new Error('EIA response has no data');
  return data.flatMap(({ period, duoarea, product, value }) => {
    const region = AREAS[duoarea ?? ''];
    const fuel = PRODUCTS[product ?? ''];
    const monday = Date.parse(`${period}T00:00:00Z`) / 1000;
    const mills = Math.round(Number(value) * 1000);
    if (!region || !fuel || !(mills > 0) || Number.isNaN(monday)) return [];
    return [{ region, fuel, mills, validFrom: monday + EFFECT_DELAY_S }];
  });
}

/** Fetch the two newest weeks for every region and fuel. */
export async function fetchReferences(eiaUrl: string, apiKey: string, fetchFn: typeof fetch = fetch): Promise<Reference[]> {
  const query = new URLSearchParams(<[string, string][]>[
    ['api_key', apiKey],
    ['frequency', 'weekly'],
    ['data[0]', 'value'],
    ...Object.keys(AREAS).map((area) => ['facets[duoarea][]', area]),
    ...Object.keys(PRODUCTS).map((product) => ['facets[product][]', product]),
    ['sort[0][column]', 'period'],
    ['sort[0][direction]', 'desc'],
    ['length', String(SERIES_COUNT * 2)],
  ]);
  const res = await fetchFn(`${eiaUrl}/petroleum/pri/gnd/data/?${query}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`EIA answered ${res.status}`);
  return parseEiaResponse(await res.json());
}

/** The columns that count in Ontario's file, and its names for the fuels. Its propane is for cars, not for filling a tank. */
const ONTARIO_AVERAGE = 'Ontario Average';
const ONTARIO_FUELS: Record<string, Fuel> = {
  'Regular Unleaded Gasoline': 'regular', 'Mid-Grade Gasoline': 'midgrade', 'Premium Gasoline': 'premium', Diesel: 'diesel',
};
/** The file goes back to 1990. Only these last weeks are read. */
const ONTARIO_WEEKS = 2;

/**
 * Ontario's Fuels Price Survey: the average of its cities each Monday, in cents a litre, with 0.0 for no price. Open
 * Government Licence - Ontario, https://data.ontario.ca/dataset/fuels-price-survey-information.
 */
export function parseOntarioCsv(csv: string): Reference[] {
  const [head = '', ...lines] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const columns = head.split(',').map((c) => c.trim());
  const [date, average, type] = [columns.indexOf('Date'), columns.findIndex((c) => c.startsWith(ONTARIO_AVERAGE)), columns.indexOf('Fuel Type')];
  if (date < 0 || average < 0 || type < 0) throw new Error('The Ontario price file has other columns than expected');
  const refs = lines.flatMap((line): Reference[] => {
    const cells = line.split(',');
    const fuel = ONTARIO_FUELS[cells[type]?.trim() ?? ''];
    const day = Date.parse(`${cells[date]?.trim()}T00:00:00Z`) / 1000;
    const mills = Math.round(Number(cells[average]) * 10);
    return fuel && mills > 0 && !Number.isNaN(day) ? [{ region: 'CA-ON', fuel, mills, validFrom: day + EFFECT_DELAY_S }] : [];
  });
  if (refs.length === 0) throw new Error('The Ontario price file has no prices');
  return Object.values(ONTARIO_FUELS).flatMap((fuel) => refs.filter((r) => r.fuel === fuel).sort((a, b) => b.validFrom - a.validFrom).slice(0, ONTARIO_WEEKS));
}

export async function fetchOntario(url: string, fetchFn: typeof fetch = fetch): Promise<Reference[]> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Ontario's price file answered ${res.status}`);
  return parseOntarioCsv(await res.text());
}

/**
 * Store new prices without changing what was in effect before `now`: live scoring has already used it, and a replay
 * must reach the same result. A price whose start has passed takes effect now instead.
 */
export function saveReferences(db: Db, refs: Reference[], now: number): void {
  const newest = db.prepare('SELECT max(valid_from) FROM reference WHERE region = ? AND fuel = ? AND valid_from <= ?').pluck();
  const insert = db.prepare('INSERT OR IGNORE INTO reference (region, fuel, valid_from, mills) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    const late = new Map<string, Reference>();
    for (const ref of refs) {
      if (ref.validFrom > now) {
        insert.run(ref.region, ref.fuel, ref.validFrom, ref.mills);
        continue;
      }
      const key = `${ref.region} ${ref.fuel}`;
      if (ref.validFrom > (late.get(key)?.validFrom ?? -Infinity)) late.set(key, ref);
    }
    for (const { region, fuel, validFrom, mills } of late.values()) {
      const current = newest.get(region, fuel, now) as number | null;
      if (current === null || validFrom > current) insert.run(region, fuel, now, mills);
    }
  })();
}

/** Prices from the repository, so the scorer works without an EIA key. Stored with their own dates on first start. */
export function loadSeed(): Reference[] {
  return JSON.parse(readFileSync(new URL('../../../data/reference.seed.json', import.meta.url), 'utf8')) as Reference[];
}

export function saveSeedIfEmpty(db: Db): void {
  if (db.prepare('SELECT 1 FROM reference LIMIT 1').get()) return;
  saveReferences(db, loadSeed(), 0);
}

/**
 * How long a Canadian price counts. If no newer one comes, the wide fixed limits take over, so that an old average never
 * turns away what a price has risen to since.
 */
export const CANADIAN_REFERENCE_S = 28 * 86_400;

/** The newest price in effect at a time. */
export function makeReferenceLookup(db: Db): ReferenceLookup {
  const find = db
    .prepare('SELECT mills FROM reference WHERE region = ? AND fuel = ? AND valid_from <= ? AND valid_from > ? ORDER BY valid_from DESC LIMIT 1')
    .pluck();
  return (region, fuel, at) => (find.get(region, fuel, at, region.startsWith('CA-') ? at - CANADIAN_REFERENCE_S : -1) as number | undefined) ?? null;
}
