import { SPEEDS, type ChargeCost, type ChargePoints, type ChargeReport, type ChargerId, type PriceStatus, type Speed } from '@openfumes/protocol';
import {
  CHARGE_AGING_S, CHARGE_BANDS, CHARGE_FRESH_S, CHARGE_MAX_SESSION_MILLS, CHARGE_STALE_S, CHARGE_TOLERANCE_MILLS, MAX_FUTURE_SKEW_S, MAX_OBSERVED_AGE_S, THROTTLE_S,
} from './constants.js';
import { currentKey, type ScoringState } from './state.js';
import { follow, latestHistory } from './track.js';
import { holdBack, recentStops, type Hold, type Stop } from './trail.js';
import type { Freshness, Rejection } from './types.js';

/** What drivers say charging costs at one charger, for one speed. */
export interface CurrentCost {
  speed: Speed;
  cost: ChargeCost;
  observedAt: number;
  reporter: string;
  status: PriceStatus;
}

/**
 * Score one report of a charging price, by the rules for gas prices with longer times. Whether the charger exists and
 * has that speed is for the caller to check: the list changes, and reports on a charger that has since gone must still
 * count when the scoring is replayed. For the same reason the caller keeps where it was, as `at`. The limits on what one
 * person earns cover chargers and gas stations together, so callers pass both kinds of report in the order they came.
 */
export function applyChargeReport(
  state: ScoringState,
  report: ChargeReport,
  at: { lat: number; lon: number } | null = null,
): { state: ScoringState; awards: ChargePoints[]; rejected: Rejection | null; held: Hold | null } {
  const person = (pubkey: string) => currentKey(state, pubkey);
  const reporter = person(report.pubkey);
  const key = `${report.chargerId} ${report.speed}`;
  const past = latestHistory([reporter, ...(state.earlier.get(reporter) ?? [])].flatMap((k) => state.chargingHistory.get(`${key} ${k}`) ?? []));

  const rejected = judgeCharge(report, past?.acceptedAt ?? null);
  if (rejected) return { state, awards: [], rejected, held: null };

  const stop: Stop = { place: report.chargerId, charger: true, at, observedAt: report.observedAt, createdAt: report.createdAt };
  const recent = recentStops(state.trails.get(reporter) ?? [], report.createdAt);
  const held = holdBack(recent, stop);

  const entry = { value: report.cost, observedAt: report.observedAt, createdAt: report.createdAt, reportId: report.id, reporter, ...(held && { held: true }) };
  const result = follow(state.charging.get(key), entry, past?.confirmedAt ?? null, { same: sameCost, age: chargeFreshness, person });
  const awards = result.awards.map((a) => ({ ...a, chargerId: report.chargerId, speed: report.speed }));

  let { totals } = state;
  const add = (pubkey: string, points: number, accepted: number) => {
    const t = totals.get(pubkey) ?? { points: 0, accepted: 0 };
    totals = totals.set(pubkey, { points: t.points + points, accepted: t.accepted + accepted });
  };
  add(reporter, 0, 1);
  for (const a of awards) add(a.pubkey, a.points, 0);

  return {
    state: {
      ...state,
      totals,
      trails: held ? state.trails : state.trails.set(reporter, [...recent, stop]),
      charging: state.charging.set(key, result.track),
      chargingHistory: state.chargingHistory.set(`${key} ${reporter}`, {
        acceptedAt: report.createdAt,
        confirmedAt: result.confirmed ? report.createdAt : (past?.confirmedAt ?? null),
      }),
    },
    awards,
    rejected: null,
    held,
  };
}

function judgeCharge({ cost, observedAt, createdAt }: ChargeReport, lastAcceptedAt: number | null): Rejection | null {
  if (observedAt > createdAt + MAX_FUTURE_SKEW_S) return 'future';
  if (observedAt < createdAt - MAX_OBSERVED_AGE_S) return 'too_old';
  if (!isPlausible(cost)) return 'out_of_band';
  return lastAcceptedAt !== null && createdAt - lastAcceptedAt < THROTTLE_S ? 'throttled' : null;
}

/** Whether a charging price is one the scorer accepts. */
export function isPlausible(cost: ChargeCost): boolean {
  if (cost.unit === 'free') return true;
  const [low, high] = CHARGE_BANDS[cost.unit];
  return cost.mills >= low && cost.mills <= high && cost.session <= CHARGE_MAX_SESSION_MILLS;
}

export function sameCost(a: ChargeCost, b: ChargeCost): boolean {
  if (a.unit === 'free' || b.unit === 'free') return a.unit === b.unit;
  return a.unit === b.unit && Math.abs(a.mills - b.mills) <= CHARGE_TOLERANCE_MILLS && Math.abs(a.session - b.session) <= CHARGE_TOLERANCE_MILLS;
}

export function chargeFreshness(observedAt: number, now: number): Freshness {
  const age = now - observedAt;
  if (age < CHARGE_FRESH_S) return 'fresh';
  if (age < CHARGE_AGING_S) return 'aging';
  return age < CHARGE_STALE_S ? 'stale' : 'expired';
}

export function currentCosts(state: ScoringState, id: ChargerId): CurrentCost[] {
  return SPEEDS.flatMap((speed) => {
    const current = state.charging.get(`${id} ${speed}`)?.current;
    return current ? [{ speed, cost: current.value, observedAt: current.observedAt, reporter: current.reporter, status: current.status }] : [];
  });
}
