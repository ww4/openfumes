import type { StationId } from '@openfumes/protocol';
import { EARNING_SPEED_MPS, EARNING_SPEED_SLACK_M, EARNING_STATIONS, EARNING_WINDOW_S, V3_FROM } from './constants.js';
import type { Station } from './types.js';

// Points and rewards are for prices someone could have driven past. A program that copies prices by the thousand would
// otherwise collect what people offer to drivers. The prices themselves count either way.

/** A report that could earn something: where, when the price was seen, and when it was sent */
export interface Stop {
  stationId: StationId;
  observedAt: number;
  createdAt: number;
}

/** Why a report earns nothing, though its prices count. `too_many`: stations in a day. `too_far`: from another report. */
export type Hold = 'too_many' | 'too_far';

/**
 * The part of a trail that still matters at a time. It goes by when reports were sent, because the relay checks that and
 * nobody checks when a price was seen.
 */
export const recentStops = (trail: readonly Stop[], at: number): Stop[] => trail.filter((s) => s.createdAt > at - EARNING_WINDOW_S);

/**
 * Whether a report earns nothing, given the person's recent ones that could earn. Those that were held back are not among
 * them: one report from far away would otherwise clear the way for the next one there.
 */
export function holdBack(recent: readonly Stop[], report: Stop, stations: ReadonlyMap<StationId, Station>): Hold | null {
  if (report.createdAt < V3_FROM) return null;
  const known = new Set(recent.map((s) => s.stationId));
  if (known.size >= EARNING_STATIONS && !known.has(report.stationId)) return 'too_many';
  // Each of them, not only the last to arrive: reports can come in any order, and small steps would add up to a long way.
  const here = stations.get(report.stationId);
  const isTooFar = here && recent.some((s) => {
    const there = s.stationId === report.stationId ? undefined : stations.get(s.stationId);
    return there && metres(here, there) > EARNING_SPEED_SLACK_M + EARNING_SPEED_MPS * Math.abs(report.observedAt - s.observedAt);
  });
  return isTooFar ? 'too_far' : null;
}

/** Whether points and rewards are paused for any station that is not already on this trail. */
export function isFull(trail: readonly Stop[], at: number): boolean {
  return at >= V3_FROM && new Set(recentStops(trail, at).map((s) => s.stationId)).size >= EARNING_STATIONS;
}

/** Whole metres between two places in a straight line, at any distance */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return Math.round(2 * 6_371_009 * Math.asin(Math.min(1, Math.sqrt(h))));
}
