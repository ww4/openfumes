import type { Claim, Pledge, PriceLine, Report } from '@openfumes/protocol';
import { PLEDGE_MAX_SATS, PLEDGE_MAX_TTL_S, PLEDGE_MIN_SATS } from './constants.js';
import type { ScoringContext } from './types.js';

const NOT_FOR_ENGINES: readonly string[] = ['def', 'kerosene', 'propane'];

export type PledgeRejection = 'other_scorer' | 'unknown_station' | 'amount' | 'lifetime';

/** The first reason to ignore a pledge, or null if it counts. */
export function judgePledge(p: Pledge, ctx: ScoringContext): PledgeRejection | null {
  // Two scorers could pick two winners for one pledge, and the pledger would owe both.
  if (p.scorer !== ctx.scorerPubkey) return 'other_scorer';
  if (!ctx.stations.has(p.stationId)) return 'unknown_station';
  if (p.sats < PLEDGE_MIN_SATS || p.sats > PLEDGE_MAX_SATS) return 'amount';
  const lifetime = p.expiresAt - p.createdAt;
  if (lifetime <= 0 || lifetime > PLEDGE_MAX_TTL_S) return 'lifetime';
  return null;
}

/**
 * A claim for each open pledge that a report wins. `accepted` is the report's lines that passed `judgeLine`. Both the
 * price and the report must be from the pledge's lifetime: the reporter alone says when they saw the price, so a report
 * made later could always claim to be from just before the end.
 */
export function matchPledges(open: Pledge[], report: Report, accepted: PriceLine[]): Claim[] {
  if (accepted.length === 0) return [];
  return open
    .filter(
      (p) =>
        p.stationId === report.stationId &&
        p.pubkey !== report.pubkey &&
        report.observedAt > p.createdAt &&
        report.observedAt < p.expiresAt &&
        report.createdAt < p.expiresAt &&
        // A pledge for any fuel is for what goes in a car or truck, not DEF, kerosene or propane.
        accepted.some((line) => (p.fuel === null ? !NOT_FOR_ENGINES.includes(line.fuel) : line.fuel === p.fuel)),
    )
    .map((p) => ({
      pledgeId: p.id, reportId: report.id, pledger: p.pubkey, reporter: report.pubkey, stationId: p.stationId, sats: p.sats,
    }));
}
