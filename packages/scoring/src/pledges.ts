import type { BountyList, Claim, FacilityReport, Pledge, PledgeFacility, PriceLine, Report } from '@openfumes/protocol';
import { BOUNTY_LIST_MAX_STATIONS, BOUNTY_MAX_AFTER_S, BOUNTY_MAX_CAP_SATS, BOUNTY_MAX_SATS, BOUNTY_MIN_AFTER_S, PLEDGE_MAX_SATS, PLEDGE_MAX_TTL_S, PLEDGE_MIN_SATS } from './constants.js';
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
        // A pledge for settling a question is won by an answer, never by a price.
        p.facility === undefined &&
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

/**
 * A claim for each open pledge for a question about a station that an answer (kind 3667) has just settled. The answer
 * that tips it is the second driver to agree, and that driver wins, whichever way it was settled: a "no" is worth as much
 * as a "yes", and paying for either gives nobody a reason to say one over the other. The pledger cannot win their own
 * pledge, and the answer must come in the pledge's lifetime.
 */
export function matchSettled(open: Pledge[], answer: FacilityReport, facility: PledgeFacility, has: boolean): Claim[] {
  return open
    .filter((p) => p.facility === facility && p.stationId === answer.stationId && p.pubkey !== answer.pubkey && answer.createdAt > p.createdAt && answer.createdAt < p.expiresAt)
    .map((p) => ({
      pledgeId: p.id, reportId: answer.id, pledger: p.pubkey, reporter: answer.pubkey, stationId: p.stationId, sats: p.sats,
      settled: { facility, has },
    }));
}

export type BountyListRejection = 'other_scorer' | 'too_many_stations' | 'amount' | 'after' | 'cap';

/** The first reason to ignore a list with automatic rewards, or null if it counts. Unknown stations are simply never paid for. */
export function judgeBountyList(l: BountyList, ctx: ScoringContext): BountyListRejection | null {
  if (l.scorer !== ctx.scorerPubkey) return 'other_scorer';
  if (l.stations.length > BOUNTY_LIST_MAX_STATIONS) return 'too_many_stations';
  if (l.startSats < 1 || l.maxSats < l.startSats || l.maxSats > BOUNTY_MAX_SATS || l.dailySats > BOUNTY_MAX_SATS) return 'amount';
  if (l.afterS < BOUNTY_MIN_AFTER_S || l.afterS > BOUNTY_MAX_AFTER_S) return 'after';
  if (l.capSats < 1 || l.capSats > BOUNTY_MAX_CAP_SATS) return 'cap';
  return null;
}

/** Whether a report has a price that a reward for any fuel is for */
export const isForEngines = (accepted: PriceLine[]): boolean => accepted.some((line) => !NOT_FOR_ENGINES.includes(line.fuel));
