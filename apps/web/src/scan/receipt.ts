import { cleanStationName, parseMills, type Fuel, type Payment } from '@openfumes/protocol';
import { ABS_MAX_MILLS, ABS_MIN_MILLS } from '@openfumes/scoring';
import { fuelIn, OTHER } from './fuels.js';

/**
 * What is taken from a receipt. Nothing else on it leaves this file: not the card, the codes of the payment, the total
 * or the gallons.
 */
export interface Receipt {
  fuel: Fuel | null;
  mills: number | null;
  /** Whether the price times the gallons is the total, so that no digit was misread */
  adds: boolean;
  payment: Payment;
  /** The receipt says something came off the price */
  discount: boolean;
  /** When it was printed by its own clock, to the minute, as if that clock showed UTC. Null when not found. */
  printed: number | null;
  name: string | null;
  /** Number and street, such as `1200 OAK STREET` */
  street: string | null;
}

const PRICE_LABEL = /PR(ICE)?\s*\/\s*G|PRICE\s*PER\s*G|UNIT\s*PRICE|\bPPG\b|\$\s*\/\s*G|\/\s*GAL/;
const DATE = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d\d|\d\d)\b/;
const TIME = /(?<![\dA-Z:])(\d{1,2}):(\d\d)(?::\d\d)?\s*([AP])?\.?M?/;
const STREET = /^\d{1,6} +(?:[NSEW]\.? +)?[A-Z0-9][A-Z0-9 .'-]*[A-Z]/;
const TOWN = /,\s*[A-Z]{2}\b|\b[A-Z]{2}\.?\s+\d{5}\b|^\d{5}(-\d{4})?$/;
const NOT_A_NAME = /WELCOME|THANK|RECEIPT|CUSTOMER|COPY|STORE|SITE|PHONE|TEL\b|WWW|\.COM|DUPLICATE|REPRINT|MERCHANT|TERMINAL|TRAN|INVOICE|PUMP|SALE|DATE|TIME|X{4}|#/;

/** Read the lines of a receipt for fuel, or null when they are not one. */
export function readReceipt(lines: readonly string[]): Receipt | null {
  const upper = lines.map((l) => l.toUpperCase());
  const gallons = findGallons(upper);
  const totals = upper.flatMap((l) => (/TOTAL|SALE|CREDIT|DEBIT|AMOUNT|CASH|\$/.test(l) ? amounts(l, 2) : []));
  // The total is rounded to a cent, and some pumps cut it off instead.
  const adds = (mills: number) => gallons !== null && totals.some((cents) => Math.abs((mills * gallons) / 10_000 - cents) < 1.01);

  const labelled = upper.flatMap((l, i) => {
    if (!PRICE_LABEL.test(l)) return [];
    const here = prices(l);
    return here.length > 0 ? here : prices(upper[i + 1] ?? '');
  });
  const all = upper.flatMap(prices);
  // Many receipts print a dot inside a zero, which makes it look like an 8. The total tells which one it is.
  const mills = labelled.find(adds) ?? all.find(adds) ?? labelled.flatMap(zeroOrEight).find(adds) ?? labelled[0] ?? null;
  if (mills === null) return null;

  const fuels = upper.flatMap((l) => fuelIn(l) ?? []);
  // Truck stops print diesel and DEF on one receipt, and which price is whose depends on the layout.
  const distinct = new Set(fuels.filter((f) => f !== OTHER));
  const named = distinct.size > 1 && ['def', 'taxfree_diesel', 'kerosene', 'propane'].some((f) => distinct.has(f as Fuel)) ? null : (fuels[0] ?? null);
  const at = upper.findIndex((l) => DATE.test(l));
  // The station is named at the top, above the date on nearly every receipt.
  const head = upper.slice(0, at > 0 ? at : 6);
  const name = head.find((l) => !STREET.test(l) && !TOWN.test(l) && !NOT_A_NAME.test(l) && !DATE.test(l) && /[A-Z]{2}/.test(l) && !/\d{4}/.test(l));
  return {
    fuel: named === OTHER ? null : named,
    mills,
    adds: adds(mills),
    payment: upper.some((l) => /\bCASH\b/.test(l) && !/CASH ?BACK/.test(l)) && !upper.some((l) => /CREDIT|DEBIT|VISA|MASTER|AMEX|DISCOVER|X{4}|\*{4}/.test(l)) ? 'cash' : 'credit',
    discount: upper.some((l) => /DISC(OUNT)?\b|REWARD|SAVED|SAVINGS|LOYALTY|OFF\s*\/\s*GAL|CENTS OFF|FUEL ?POINTS|MEMBER|COUPON|ROLLBACK/.test(l)),
    printed: findTime(upper),
    name: name ? cleanStationName(titleCase(name)) : null,
    street: head.find((l) => STREET.test(l) && !DATE.test(l)) ?? null,
  };
}

/** Amounts with that many decimals, in the last decimal's unit. */
function amounts(line: string, decimals: number): number[] {
  return [...line.matchAll(new RegExp(`(?<![\\d.])(\\d{1,4})\\.(\\d{${decimals}})(?!\\d)`, 'g'))].map((m) => Number(m[1]! + m[2]!));
}

function prices(line: string): number[] {
  return [...line.matchAll(/(?<![\d.])(\d\.\d{3})(?!\d)/g)]
    .map((m) => parseMills(m[1]!)!)
    .filter((mills) => mills >= ABS_MIN_MILLS && mills <= ABS_MAX_MILLS);
}

/** Every price that could have been printed if some of its eights are zeros, or the other way round. */
function zeroOrEight(mills: number): number[] {
  const options = [...String(mills)].reduce<string[]>((starts, digit) => starts.flatMap((s) => (digit === '0' || digit === '8' ? [`${s}0`, `${s}8`] : [s + digit])), ['']);
  return options.map(Number).filter((option) => option !== mills && option >= ABS_MIN_MILLS && option <= ABS_MAX_MILLS);
}

/** In thousandths of a gallon. */
function findGallons(lines: string[]): number | null {
  for (const [i, line] of lines.entries()) {
    const beside = /(?<![\d.])(\d{1,3}\.\d{3})\s*G(AL|\b)/.exec(line)?.[1];
    const named = /\bGAL(LON)?S?\b|VOLUME|\bQTY\b/.test(line) && !PRICE_LABEL.test(line);
    const found = beside ?? (named ? /(?<![\d.])\d{1,3}\.\d{3}(?!\d)/.exec(`${line} ${lines[i + 1] ?? ''}`)?.[0] : undefined);
    if (found) return Number(found.replace('.', ''));
  }
  return null;
}

function findTime(lines: string[]): number | null {
  const at = lines.findIndex((l) => DATE.test(l));
  const [, month, day, year] = DATE.exec(lines[at] ?? '') ?? [];
  if (!year) return null;
  const near = [lines[at]!.replace(DATE, ' '), lines[at + 1] ?? '', lines[at - 1] ?? ''];
  const [, h, minute, half] = near.map((l) => TIME.exec(l)).find((m) => m) ?? [];
  if (!h || (half && (Number(h) < 1 || Number(h) > 12))) return null;
  const hour = half ? (Number(h) % 12) + (half === 'P' ? 12 : 0) : Number(h);
  const [y, mo, d, mi] = [year.length === 2 ? 2000 + Number(year) : Number(year), Number(month), Number(day), Number(minute)];
  const time = Date.UTC(y, mo - 1, d, hour, mi);
  const back = new Date(time);
  return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d && hour < 24 && mi < 60 ? time / 1000 : null;
}

function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|[ \-&/])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase()).replace(/\b(Bp|Qt|Ta|Cvs|Usa)\b/g, (w) => w.toUpperCase());
}

const HOUR = 3600;
/** A receipt's clock may be this far ahead of the phone's before its hour is taken to be wrong */
const DRIFT = 600;

/**
 * When a receipt was really printed, in Unix seconds. Pumps often miss the change to or from summer time, so one that
 * is up to about an hour ahead is set back an hour. Null when it is further ahead, because then nothing is known.
 */
export function whenPrinted(printed: number, now: number, zoneMinutes = new Date(now * 1000).getTimezoneOffset()): number | null {
  const at = printed + zoneMinutes * 60;
  if (at <= now) return at;
  if (at <= now + DRIFT) return now;
  return at - HOUR <= now + DRIFT ? Math.min(now, at - HOUR) : null;
}

const ROAD_WORDS = new Set(['N', 'S', 'E', 'W', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'RD', 'ROAD', 'ST', 'STREET', 'AVE', 'AVENUE', 'HWY', 'HIGHWAY', 'PK', 'PIKE', 'DR', 'DRIVE', 'BLVD', 'BOULEVARD', 'LN', 'LANE', 'WAY', 'PKWY', 'PARKWAY', 'CT', 'RTE', 'ROUTE', 'US', 'KY']);

/** Whether a receipt's street and a station's address share a word that names the road. Null when there is nothing to compare. */
export function sameStreet(street: string, address: string): boolean | null {
  const words = (text: string) => text.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w && !ROAD_WORDS.has(w));
  const [ours, theirs] = [words(street.replace(/^\d+ +/, '')), words(address.split(',')[0]!.replace(/^\d+ +/, ''))];
  return ours.length === 0 || theirs.length === 0 ? null : ours.some((w) => theirs.includes(w));
}
