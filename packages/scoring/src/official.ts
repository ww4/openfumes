import type { Fuel, StationId } from '@openfumes/protocol';
import { Grid, isUnnamedStation } from './chain.js';
import type { Station } from './types.js';

// Prices that a government publishes for each station. They are shown beside what drivers report and never become reports:
// scoring does not see them. This file matches the government's stations to ours and picks which price is the newer one.

/** One station on an official list, with its prices on the list's day */
export interface OfficialStation {
  /** The list's own id for it, which stays the same from day to day */
  ref: string;
  name: string;
  brand: string | null;
  /** Number, street and town, as `427 rue Rivière, Cowansville` */
  address: string;
  /** Null when the list has no place for it. It is then matched to nothing. */
  lat: number | null;
  lon: number | null;
  /** In thousandths of a dollar per litre */
  prices: Partial<Record<Fuel, number>>;
}

/** Why an official station is one of ours, strongest first */
export type MatchReason = 'address' | 'brand' | 'place';
/** Why it is none of ours */
export type NoMatch = 'no_place' | 'nothing_near' | 'other_brand' | 'too_far' | 'unclear' | 'taken';

export interface Matches {
  /** Our station for each official one that has one. No station of ours is there twice. */
  matched: Map<string, { stationId: StationId; reason: MatchReason; metres: number }>;
  unmatched: Map<string, NoMatch>;
}

/** Further apart than this, not even the same address is the same station */
const LOOK_M = 400;
/** With the same brand. Two of one brand are seldom this close, and then it is unclear which is meant. */
const SAME_BRAND_M = 150;
/** With nothing known about our station but where it is */
const SAME_PLACE_M = 50;
/** A station of another brand this close to the official place is more likely the one meant, under an older name, than one further off */
const RIGHT_THERE_M = 40;
/** A second candidate that is less than this much further away makes a match unclear */
const CLEARLY_NEARER_M = 60;

const plain = (text: string | null | undefined) =>
  (text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’]/g, ' ');

/** Brands by how their signs and lists write them. The first that fits counts. */
const BRANDS: [brand: string, written: RegExp][] = [
  ['petro-canada', /\bpetro[- ]?canada\b|\bpetro-?pass\b/], ['canadian-tire', /canadian tire|\bessence ?\+|\bgas ?\+/], ['couche-tard', /couche[- ]?tard|\bcircle k\b/],
  ['petro-t', /\bpetro-?t\b/], ['esso', /\besso\b/], ['shell', /\bshell\b/], ['ultramar', /\bultramar\b/], ['harnois', /\bharnois\b/], ['irving', /\birving\b/],
  ['sonic', /\bsonic\b/], ['crevier', /\bcrevier\b/], ['nutrinor', /\bnutrinor\b/], ['costco', /\bcostco\b/], ['paquet', /\bpaquet\b/], ['eko', /\beko\b/],
  ['mobil', /\bmobil\b/], ['petroplus', /\bpetroplus\b/], ['miraco', /\bmiraco\b/], ['belisle', /\bbelisle\b/], ['sonerco', /\bsonerco\b/], ['belzile', /\bbelzile\b/],
  ['axco', /\baxco\b/], ['intergaz', /\bintergaz\b/], ['petronor', /\bpetronor\b/], ['macewen', /\bmacewen\b/], ['stinson', /\bstinson\b/], ['olco', /\bolco\b/],
  ['petroles-maurice', /petroles maurice/], ['super-gaz', /super gaz/], ['turmel', /\bturmel\b/], ['pioneer', /\bpioneer\b/], ['chevron', /\bchevron\b/],
];

/** Every brand that a station's name and sign mention. Several are usual: a Couche-Tard that sells Irving. */
export function brandsOf(...texts: (string | null | undefined)[]): Set<string> {
  const text = texts.map(plain).join(' | ');
  return new Set(BRANDS.flatMap(([brand, written]) => (written.test(text) ? [brand] : [])));
}

/** Words of an address that say only what sort of street it is, or which way */
const STREET_WORDS = new Set([
  'rue', 'av', 'ave', 'avenue', 'boul', 'bd', 'blvd', 'boulevard', 'ch', 'chemin', 'route', 'rte', 'rang', 'montee', 'place', 'autoroute', 'aut', 'st', 'street',
  'road', 'rd', 'de', 'des', 'du', 'd', 'la', 'le', 'les', 'l', 'est', 'ouest', 'nord', 'sud', 'east', 'west', 'north', 'south', 'e', 'o', 'n', 's', 'saint', 'sainte', 'ste', 'highway',
]);

/** The house number and the telling words of the street, or null when there is no number to go by. */
export function readAddress(address: string | null | undefined): { number: string; street: Set<string> } | null {
  const [first = ''] = plain(address).split(',');
  const found = /^\s*(\d+)(?:\s*-?\s*[a-z]\b)?(?:\s*[-–]\s*\d+)?\s+(.+)$/.exec(first);
  if (!found) return null;
  return { number: found[1]!, street: new Set(found[2]!.split(/[^a-z0-9]+/).filter((w) => w && !STREET_WORDS.has(w))) };
}

function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [readAddress(a), readAddress(b)];
  return x !== null && y !== null && x.number === y.number && [...x.street].some((w) => y.street.has(w));
}

/**
 * Both have a house number, and the two are not of one lot. Streets are written in too many ways to go by them here, and
 * the two sources often differ by a door or two, such as 9401 and 9403.
 */
function otherAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [readAddress(a), readAddress(b)];
  return x !== null && y !== null && Math.abs(Number(x.number) - Number(y.number)) > 4;
}

/**
 * Find our station for each official one. A price at the wrong station is worse than none, so what is unclear stays without
 * a match: when two fit about as well, when the signs name other brands, or when only the distance speaks for it and that is
 * more than a forecourt. Each station of ours is used once, by the official one that fits it best.
 */
export function matchOfficial(official: readonly OfficialStation[], stations: Iterable<Station>): Matches {
  const grid = new Grid<Station>();
  for (const s of stations) if (s.gone === undefined && !s.partOf) grid.add(s);
  const matched: Matches['matched'] = new Map();
  const unmatched: Matches['unmatched'] = new Map();
  const found: { ref: string; stationId: StationId; reason: MatchReason; metres: number }[] = [];

  for (const o of official) {
    if (o.lat === null || o.lon === null) {
      unmatched.set(o.ref, 'no_place');
      continue;
    }
    const theirs = brandsOf(o.brand, o.name);
    const near = grid.near({ lat: o.lat, lon: o.lon }, LOOK_M).map(({ site, metres }) => {
      const ours = brandsOf(site.brand, site.name);
      const brand = [...theirs].some((b) => ours.has(b));
      const address = sameAddress(o.address, site.address);
      const silent = isUnnamedStation(site) || (ours.size === 0 && theirs.size === 0);
      const reason: MatchReason | null = address ? 'address'
        : otherAddress(o.address, site.address) && metres > SAME_PLACE_M ? null
          : brand && metres <= SAME_BRAND_M ? 'brand'
            : silent && metres <= SAME_PLACE_M ? 'place' : null;
      return { site, metres, brand, reason };
    });
    if (near.length === 0) {
      unmatched.set(o.ref, 'nothing_near');
      continue;
    }
    const byAddress = near.filter((n) => n.reason === 'address');
    const fits = byAddress.length > 0 ? byAddress : near.filter((n) => n.reason !== null);
    const best = fits[0];
    if (!best) {
      unmatched.set(o.ref, near.some((n) => n.brand) ? 'too_far' : near[0]!.metres <= SAME_BRAND_M ? 'other_brand' : 'nothing_near');
      continue;
    }
    // Two of one brand across the road from each other, or a pin without a name beside a named station.
    const rivals = byAddress.length > 0 ? fits.slice(1) : near.filter((n) => n !== best && (n.reason !== null || (best.reason === 'place' && n.metres <= SAME_BRAND_M)));
    const rightThere = near[0]!;
    const passedOver = best.reason !== 'address' && rightThere !== best && rightThere.metres <= RIGHT_THERE_M && best.metres > RIGHT_THERE_M;
    if (passedOver || rivals.some((r) => r.metres - best.metres < CLEARLY_NEARER_M)) {
      unmatched.set(o.ref, 'unclear');
      continue;
    }
    found.push({ ref: o.ref, stationId: best.site.id, reason: best.reason!, metres: best.metres });
  }

  const strength: MatchReason[] = ['address', 'brand', 'place'];
  const used = new Set<StationId>();
  for (const { ref, ...match } of found.sort((a, b) => strength.indexOf(a.reason) - strength.indexOf(b.reason) || a.metres - b.metres || (a.ref < b.ref ? -1 : 1))) {
    if (used.has(match.stationId)) {
      unmatched.set(ref, 'taken');
      continue;
    }
    used.add(match.stationId);
    matched.set(ref, match);
  }
  return { matched, unmatched };
}

/** What every price needs for being compared by its age */
interface Dated {
  fuel: Fuel;
  payment: 'credit' | 'cash';
  observedAt: number;
}

/**
 * The prices to show at a station: for each fuel the newer of what a driver reported and the official one, which is a posted
 * price and so stands against the credit price. At the same moment the driver's counts. Cash prices are always drivers'.
 */
export function newerPrices<R extends Dated, O extends Dated>(reported: readonly R[], official: readonly O[]): (R | O)[] {
  const posted = (fuel: Fuel) => reported.find((p) => p.fuel === fuel && p.payment === 'credit');
  const newer = official.filter((o) => (posted(o.fuel)?.observedAt ?? -Infinity) < o.observedAt);
  const replaced = new Set(newer.map((o) => o.fuel));
  return [...reported.filter((p) => p.payment === 'cash' || !replaced.has(p.fuel)), ...newer];
}
