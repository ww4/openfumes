/**
 * Street addresses the way people type them and the way OpenStreetMap writes them, brought to one form so that
 * "4140 SE Harrison St., Milwaukie, OR 97222" and "4140 Southeast Harrison Street, Milwaukie" compare equal.
 */

const WORDS: Record<string, string> = {
  st: 'street', str: 'street', ave: 'avenue', av: 'avenue', rd: 'road', dr: 'drive', blvd: 'boulevard', ln: 'lane', ct: 'court',
  pl: 'place', pkwy: 'parkway', pky: 'parkway', hwy: 'highway', hiway: 'highway', fwy: 'freeway', expy: 'expressway', tpke: 'turnpike',
  cir: 'circle', ter: 'terrace', trl: 'trail', sq: 'square', ctr: 'center', xing: 'crossing', mtn: 'mountain', ft: 'fort', mt: 'mount',
  n: 'north', s: 'south', e: 'east', w: 'west', ne: 'northeast', nw: 'northwest', se: 'southeast', sw: 'southwest',
  rte: 'route', rt: 'route', frontage: 'frontage', cr: 'county road', fm: 'farm to market', jr: 'junior',
};
/** Ways of writing a numbered road that mean the same one */
const ROADS: [RegExp, string][] = [
  [/\b(?:us|u s|united states)(?: (?:highway|route))? (\d+[a-z]?)\b/g, 'us $1'],
  // "SR 9" is a state route, but "Charlie Smith Sr Hwy" is a senior
  [/\bsr (\d+[a-z]?)\b/g, 'route $1'],
  [/\bsr\b/g, 'senior'],
  [/\b(?:state route|state road|state highway|route|highway)( \d+[a-z]?)\b/g, 'route$1'],
  [/\b(?:interstate|i)(?: highway)? (\d+)\b/g, 'interstate $1'],
];
const UNIT = /\b(?:suite|ste|unit|apt|apartment|bldg|building|space|spc|lot)\b.*$|#.*$/;

const plain = (text: string) =>
  text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.']/g, '').replace(/&/g, ' and ');

/** A street brought to one form: whole words, numbered roads written one way, no suite or unit */
export function normalizeStreet(street: string): string {
  let s = plain(street).replace(UNIT, ' ').replace(/[^a-z0-9#]+/g, ' ').trim();
  s = s.split(' ').map((w) => WORDS[w] ?? w).join(' ');
  for (const [pattern, to] of ROADS) s = s.replace(pattern, to);
  return s.replace(/\s+/g, ' ').trim();
}

export const normalizeTown = (town: string): string =>
  plain(town).replace(/\bsaint\b/g, 'st').replace(/\bmount\b/g, 'mt').replace(/\bfort\b/g, 'ft').replace(/[^a-z0-9]+/g, ' ').trim();

export interface Address {
  /** The house number, such as `4140` or `12a` */
  number: string;
  street: string;
  town: string | null;
}

const STATE = /^(?:[a-z]{2}|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|alberta|british columbia|manitoba|new brunswick|newfoundland|newfoundland and labrador|nova scotia|ontario|prince edward island|quebec|saskatchewan|northwest territories|nunavut|yukon)$/;
/** A Canadian postal code, `M5X 1A9`. It says nothing the town does not. */
const POSTAL_CODE = /\b[a-z]\d[a-z][ -]?\d[a-z]\d\b/gi;

/**
 * A typed address, or null when the text does not start with a house number and a street. The town is the first part after
 * a comma that is not just a state, a province or a ZIP code ("Milwaukie, OR 97222" and "Milwaukie OR" both give Milwaukie). Without
 * a comma there is no telling where the street ends, so there is no town.
 */
export function parseAddress(text: string): Address | null {
  const [first = '', ...rest] = text.replace(POSTAL_CODE, ' ').split(',').map((p) => p.trim()).filter(Boolean);
  const m = /^(\d+[a-z]?)(?:-\d+)?\s+(.+)$/i.exec(first);
  if (!m) return null;
  const street = normalizeStreet(m[2]!);
  if (!/[a-z]/.test(street)) return null;
  let town: string | null = null;
  for (const part of rest) {
    const words = plain(part).replace(/\b\d{5}(?:-\d{4})?\b/g, ' ').replace(/[^a-z ]+/g, ' ').trim();
    if (!words || STATE.test(words)) continue;
    // "Milwaukie OR": the state after the town
    const last = words.split(' ').at(-1)!;
    town = normalizeTown(words.includes(' ') && last.length === 2 && STATE.test(last) ? words.slice(0, -3) : words);
    break;
  }
  return { number: m[1]!.toLowerCase(), street, town };
}

/** A station's address as it is kept, `4140 Southeast Harrison Street, Milwaukie`, or null without a house number */
export function knownAddress(address: string): Address | null {
  const [street = '', town] = address.split(',').map((p) => p.trim());
  const parsed = parseAddress(street);
  return parsed && { ...parsed, town: town ? normalizeTown(town) : null };
}

/**
 * The same house on the same street, in a town that does not say otherwise. Typed without commas, the street may run on
 * into the town, state and ZIP code ("4140 SE Harrison St Milwaukie OR 97222"): whatever follows the street must then
 * be the town, or nothing.
 */
export function sameAddress(typed: Address, known: Address): boolean {
  if (typed.number !== known.number) return false;
  if (typed.street === known.street) return !typed.town || !known.town || typed.town === known.town;
  if (typed.town || !typed.street.startsWith(`${known.street} `)) return false;
  const after = typed.street.slice(known.street.length).replace(/\b\d{5}(?: \d{4})?\b/g, ' ').trim().split(' ').filter(Boolean);
  if (after.length > 1 && after.at(-1)!.length === 2 && STATE.test(after.at(-1)!)) after.pop();
  if (after.length === 1 && STATE.test(after[0]!) && after[0]!.length === 2) after.pop();
  return after.length === 0 || (known.town !== null && normalizeTown(after.join(' ')) === known.town);
}
