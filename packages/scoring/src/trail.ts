import type { ChargerId, StationId } from '@openfumes/protocol';
import { CHARGE_LIMITS_FROM, EARNING_SPEED_MPS, EARNING_SPEED_SLACK_M, EARNING_STATIONS, EARNING_WINDOW_S, V3_FROM } from './constants.js';

// Points and rewards are for prices someone could have driven past. A program that copies prices by the thousand would
// otherwise collect what people offer to drivers. The prices themselves count either way.

/** A report that could earn something: where, when the price was seen, and when it was sent */
export interface Stop {
  /** Gas stations and chargers count together: it is one person driving */
  place: StationId | ChargerId;
  charger?: true;
  /** Where it is, or null when that is not known, and then it is never too far */
  at: { lat: number; lon: number } | null;
  observedAt: number;
  createdAt: number;
}

/** Why a report earns nothing, though its prices count. `too_many`: places in a day. `too_far`: from another report. */
export type Hold = 'too_many' | 'too_far';

/**
 * The part of a trail that still matters at a time. It goes by when reports were sent, because the relay checks that and
 * nobody checks when a price was seen.
 */
export const recentStops = (trail: readonly Stop[], at: number): Stop[] => trail.filter((s) => s.createdAt > at - EARNING_WINDOW_S);

/** Those that count towards the limits at a time, which chargers do not until CHARGE_LIMITS_FROM */
const counted = (stops: readonly Stop[], at: number): readonly Stop[] => (at < CHARGE_LIMITS_FROM ? stops.filter((s) => !s.charger) : stops);

/**
 * Whether a report earns nothing, given the person's recent ones that could earn. Those that were held back are not among
 * them: one report from far away would otherwise clear the way for the next one there.
 */
export function holdBack(recent: readonly Stop[], report: Stop): Hold | null {
  if (report.createdAt < (report.charger ? CHARGE_LIMITS_FROM : V3_FROM)) return null;
  const others = counted(recent, report.createdAt);
  const known = new Set(others.map((s) => s.place));
  if (known.size >= EARNING_STATIONS && !known.has(report.place)) return 'too_many';
  // Each of them, not only the last to arrive: reports can come in any order, and small steps would add up to a long way.
  const isTooFar = others.some((s) =>
    report.at && s.at && s.place !== report.place &&
    metres(report.at, s.at) > EARNING_SPEED_SLACK_M + EARNING_SPEED_MPS * Math.abs(report.observedAt - s.observedAt));
  return isTooFar ? 'too_far' : null;
}

/** Whether points and rewards are paused for any place that is not already on this trail. */
export function isFull(trail: readonly Stop[], at: number): boolean {
  return at >= V3_FROM && new Set(counted(recentStops(trail, at), at).map((s) => s.place)).size >= EARNING_STATIONS;
}

/** Whole metres between two places in a straight line, at any distance */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return Math.round(2 * 6_371_009 * Math.asin(Math.min(1, Math.sqrt(h))));
}
