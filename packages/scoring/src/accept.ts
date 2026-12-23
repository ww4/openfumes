import { countryOf, unitsIn, type Country, type PriceLine, type Report } from '@openfumes/protocol';
import {
  ABS_LIMITS_MILLS, BAND_HIGH, BAND_LOW, MAX_FUTURE_SKEW_S, MAX_OBSERVED_AGE_S, THROTTLE_S,
} from './constants.js';
import type { Rejection, ScoringContext } from './types.js';

/**
 * The first reason to reject a price line, in the order the spec lists them, or null to accept it.
 * `lastAcceptedAt` is the `createdAt` of the last line this key had accepted for the same station, fuel and payment.
 */
export function judgeLine(
  report: Report,
  line: PriceLine,
  ctx: ScoringContext,
  lastAcceptedAt: number | null,
): Rejection | null {
  const station = ctx.stations.get(report.stationId);
  if (!station) return 'unknown_station';
  const { currency, unit } = unitsIn(countryOf(station));
  if (report.currency !== currency || report.unit !== unit) return 'wrong_units';
  if (report.observedAt > report.createdAt + MAX_FUTURE_SKEW_S) return 'future';
  if (report.observedAt < report.createdAt - MAX_OBSERVED_AGE_S) return 'too_old';

  const [low, high] = priceBand(ctx.reference(station.region, line.fuel, report.createdAt), countryOf(station));
  if (line.mills < low || line.mills > high) return 'out_of_band';

  if (lastAcceptedAt !== null && report.createdAt - lastAcceptedAt < THROTTLE_S) return 'throttled';
  return null;
}

/** The lowest and highest price accepted, given the regional reference price in the country's own units. */
export function priceBand(reference: number | null, country: Country): [low: number, high: number] {
  if (reference === null) return [...ABS_LIMITS_MILLS[country]];
  // Prices are whole mills. The epsilon keeps a price exactly on an edge inside despite floating point.
  return [Math.ceil(reference * BAND_LOW - 1e-6), Math.floor(reference * BAND_HIGH + 1e-6)];
}
