import { PRICE_EVIDENCE, type Country, type PriceLine } from '@openfumes/protocol';
import { MATCH_TOLERANCE_BY_COUNTRY, OUTRANKS_S, PUMP_WARNING_S } from './constants.js';
import type { Sighting, Track } from './track.js';

// What happens when two things at a station say different prices. The receipt is what was paid, so it counts most. A sign
// counts least: it is read from further away, often from a moving car.

type Seen = Sighting<PriceLine>;

/** A pump that showed `pumpMills` and charged `paidMills`. */
export interface PumpWarning {
  pumpMills: number;
  paidMills: number;
  observedAt: number;
  reporters: readonly string[];
}

/** Whether two amounts at a station in this country are the same price. */
export function sameMills(a: number, b: number, country: Country): boolean {
  return Math.abs(a - b) <= MATCH_TOLERANCE_BY_COUNTRY[country];
}

/** Whether a warning is recent enough to count. */
export function isWarned({ observedAt }: { observedAt: number }, now: number): boolean {
  return now - observedAt < PUMP_WARNING_S;
}

/** Whether two sightings are about the same moment, do not agree, and the first has the stronger evidence. Typed prices have none to compare. */
function overrules(a: Seen, b: Seen, country: Country): boolean {
  if (!a.value.evidence || !b.value.evidence) return false;
  return (
    PRICE_EVIDENCE.indexOf(a.value.evidence) < PRICE_EVIDENCE.indexOf(b.value.evidence) &&
    Math.abs(a.observedAt - b.observedAt) <= OUTRANKS_S && !sameMills(a.value.mills, b.value.mills, country)
  );
}

/** Whether a photo shows the price that this pump is known to show and not to charge. */
function isKnownWrong({ value, createdAt }: Seen, before: Track<PriceLine> | undefined, warning: PumpWarning | undefined, country: Country): boolean {
  return (
    warning !== undefined && before !== undefined && isWarned(warning, createdAt) && value.evidence === 'photo' &&
    sameMills(value.mills, warning.pumpMills, country) && !sameMills(value.mills, before.current.value.mills, country)
  );
}

/** Whether a sighting becomes the current price whatever its time. Null when the newest does. */
export function rank(entry: Seen, before: Track<PriceLine> | undefined, warning: PumpWarning | undefined, country: Country): boolean | null {
  if (before === undefined) return null;
  if (overrules(before.current, entry, country) || isKnownWrong(entry, before, warning, country)) return false;
  return overrules(entry, before.current, country) ? true : null;
}

/** Leave out photos that something stronger shows to be wrong, so they cannot confirm a price later. */
export function withoutWrong(track: Track<PriceLine>, entry: Seen, country: Country): Track<PriceLine> {
  const { current, recent } = track;
  const lost = (entry.value.evidence === 'photo' || entry.value.evidence === 'sign') && current.reportId !== entry.reportId && !sameMills(entry.value.mills, current.value.mills, country);
  const kept = recent.filter((s) => !overrules(current, s, country) && !(lost && s === entry));
  return kept.length === recent.length ? track : { ...track, recent: kept };
}

/**
 * The warning for a pump after one more sighting. Only a receipt starts one, from someone who also gave what the pump
 * showed: two people's reports can differ because the price changed between them.
 */
export function checkPump(
  entry: Seen,
  before: Track<PriceLine> | undefined,
  after: Track<PriceLine>,
  warning: PumpWarning | undefined,
  { person, isPlausible, country }: { person: (pubkey: string) => string; isPlausible: (mills: number) => boolean; country: Country },
): PumpWarning | undefined {
  const { value, observedAt, createdAt, reporter } = entry;
  const open = warning && isWarned(warning, createdAt) ? warning : undefined;
  const own = before?.recent.find((s) => person(s.reporter) === reporter && s.value.evidence === 'photo' && overrules(entry, s, country));
  const shown = value.evidence === 'receipt' ? (value.pumpMills ?? own?.value.mills) : undefined;
  if (shown !== undefined && isPlausible(shown)) {
    if (sameMills(shown, value.mills, country)) return undefined;
    const others = open && sameMills(open.pumpMills, shown, country) ? open.reporters.filter((r) => person(r) !== reporter) : [];
    return { pumpMills: shown, paidMills: value.mills, observedAt: Math.max(observedAt, open?.observedAt ?? 0), reporters: [...others, reporter] };
  }
  // The price has since become what the pump shows, or the pump shows something else now.
  if (open && sameMills(after.current.value.mills, open.pumpMills, country)) return undefined;
  if (value.evidence === 'photo' && sameMills(value.mills, after.current.value.mills, country)) return undefined;
  return open;
}
