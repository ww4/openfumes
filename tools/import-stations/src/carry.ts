import { countryOf, COUNTRIES, FACILITIES, nameKey, type Country } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';

/**
 * How far a redrawn station can move and still be the same one. Drawing the building instead of a pin moves the middle
 * by a few tens of meters at most.
 */
export const SAME_STATION_M = 50;
/** A new list with fewer stations than this share of the old one is more likely a broken download than closings. */
export const MIN_KEPT = 0.97;
const M_PER_DEGREE = 111_195;

function metersApart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const x = (b.lon - a.lon) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(x, b.lat - a.lat) * M_PER_DEGREE;
}

/** Whether two stations carry the same name or the same brand */
function sameSign(a: Station, b: Station): boolean {
  if (a.brand !== null && b.brand !== null && nameKey(a.brand) === nameKey(b.brand)) return true;
  return nameKey(a.name) !== '' && nameKey(a.name) === nameKey(b.name);
}

/**
 * Bring forward what the last list knew that OpenStreetMap does not say: which ids a station had before, when OpenStreetMap
 * changed what it says about each facility, and which stations are gone. `now` is when this list was made.
 *
 * A station that left, with a new one of the same name or brand within 50 m, was redrawn: the new one takes over its
 * ids. One that left without such a match is kept, marked gone, so that what drivers said about it still counts.
 */
export function carryOver(previous: Station[], next: Station[], now: number): Station[] {
  const before = new Map(previous.map((s) => [s.id, s]));
  const ids = new Set(next.map((s) => s.id));
  const left = previous.filter((s) => !ids.has(s.id) && s.gone === undefined);
  const arrived = next.filter((s) => !before.has(s.id));

  // Nearest pairs first, so that two stations redrawn side by side each find their own.
  const pairs = left.flatMap((old) => arrived.map((neu) => ({ old, neu, m: metersApart(old, neu) })))
    .filter(({ old, neu, m }) => m <= SAME_STATION_M && sameSign(old, neu))
    .sort((a, b) => a.m - b.m);
  const takenOver = new Map<string, Station>();
  const matched = new Set<string>();
  for (const { old, neu } of pairs) {
    if (matched.has(old.id) || takenOver.has(neu.id)) continue;
    matched.add(old.id);
    takenOver.set(neu.id, old);
  }

  const carried = next.map((station): Station => {
    const old = before.get(station.id) ?? takenOver.get(station.id);
    if (!old) return station;
    const was = before.has(station.id) ? old.was : [...(old.was ?? []), old.id];
    const changed = { ...old.changed };
    for (const facility of FACILITIES) {
      if (old.facilities?.[facility] !== station.facilities?.[facility]) changed[facility] = now;
    }
    return {
      ...station,
      ...(was && was.length > 0 && { was }),
      ...(Object.keys(changed).length > 0 && { changed }),
    };
  });
  const gone = previous
    .filter((s) => !ids.has(s.id) && !matched.has(s.id))
    .map((s) => (s.gone === undefined ? { ...s, gone: now } : s));
  // A station that was gone and was drawn again under the same id is simply back.
  return [...carried, ...gone].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Throws when a country's new list looks broken rather than changed. */
export function checkShrink(previous: Station[], next: Station[], country: Country = 'US'): void {
  const live = (list: Station[]) => list.filter((s) => s.gone === undefined).length;
  if (live(next) < live(previous) * MIN_KEPT) {
    throw new Error(`The new list has ${live(next)} stations in ${COUNTRIES[country].name}, the last one ${live(previous)}. Not replacing it. If so many really closed, delete the old list and run again.`);
  }
}

/** Far fewer than each country has, but more than a broken download would leave */
export const MIN_STATIONS: Record<Country, number> = { US: 100_000, CA: 9_000 };

/**
 * The list to write, from the last one and what was built for each country now. Each country is checked by itself, since
 * losing a quarter of Canada would not show in the total.
 *
 * A US list that looks broken stops everything, as there is nothing worth writing without it. Canada comes from an extract
 * of its own, which can fail by itself, so then the last Canadian list stays as it was and `warn` says why. `shipped` is the
 * list that came with the app: a server whose last list is from before Canada starts from the Canadian stations in there.
 */
export function nextList(
  { previous, shipped = [], us, canada, now }: { previous: Station[]; shipped?: Station[]; us: Station[]; canada: Station[] | { problem: string }; now: number },
  warn: (line: string) => void,
): Station[] {
  // A border that a mapper moves must not turn a station's dollars into others: where a station is stays as it was.
  const known = new Map(previous.map((s) => [s.id, countryOf(s)]));
  const own = (list: Station[], country: Country) => list.filter((s) => (known.get(s.id) ?? country) === country);
  const inCountry = (list: Station[], country: Country) => list.filter((s) => countryOf(s) === country);

  const usBefore = inCountry(previous, 'US');
  const usNow = own(us, 'US');
  checkCount(usNow, 'US');
  checkShrink(usBefore, usNow, 'US');
  const taken = new Set(usNow.map((s) => s.id));

  const before = inCountry(previous, 'CA');
  const canadaBefore = before.length > 0 ? before : own(inCountry(shipped, 'CA'), 'CA').filter((s) => !taken.has(s.id));
  const canadaNext = (): Station[] => {
    try {
      if ('problem' in canada) throw new Error(canada.problem);
      const found = own(canada, 'CA').filter((s) => !taken.has(s.id));
      checkCount(found, 'CA');
      checkShrink(canadaBefore, found, 'CA');
      return carryOver(canadaBefore, found, now);
    } catch (error) {
      warn(`Canada stays as it was, with ${canadaBefore.length} stations: ${error instanceof Error ? error.message : String(error)}`);
      return canadaBefore;
    }
  };
  return [...carryOver(usBefore, usNow, now), ...canadaNext()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

function checkCount(list: Station[], country: Country): void {
  if (list.length < MIN_STATIONS[country]) throw new Error(`Only ${list.length} stations found in ${COUNTRIES[country].name}, expected ${MIN_STATIONS[country]}`);
}
