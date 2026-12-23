import {
  countryOf, FUELS, stationGeohash, unitsIn,
  type ChargeCost, type Country, type Facility, type Fuel, type Payment, type PointsAward, type PriceLine, type Report, type StationId, type StationState,
} from '@openfumes/protocol';
import { Map as ImmutableMap, Set as ImmutableSet } from 'immutable';
import { judgeLine, priceBand } from './accept.js';
import { MAX_KEYS_PER_PERSON } from './constants.js';
import type { FacilityTally } from './facilities.js';
import { freshness } from './freshness.js';
import { checkPump, rank, sameMills, withoutWrong, type PumpWarning } from './pump.js';
import { changed, follow, latestHistory, type KeyHistory, type Track } from './track.js';
import type { NameVote, Rejection, ScoringContext } from './types.js';

/** Who calls one station what, in the order they first said so. */
interface Naming {
  votes: readonly NameVote[];
  /** The key of the name that counts, and how it is spelled */
  confirmed: string | null;
  spelling: string | null;
  /** Points are given once per station */
  paid: boolean;
}

/** Opaque to callers. Maps are persistent, so each report shares structure with the state before it. */
export interface ScoringState {
  /** By `trackKey` */
  readonly tracks: ImmutableMap<string, Track<PriceLine>>;
  /** By `trackKey` and public key */
  readonly history: ImmutableMap<string, KeyHistory>;
  readonly geohashes: ImmutableMap<StationId, string>;
  /** Where each station with a price is, which says what its prices are in */
  readonly countries: ImmutableMap<StationId, Country>;
  /** `accepted` counts reports with at least one accepted line */
  readonly totals: ImmutableMap<string, { points: number; accepted: number }>;
  /** Keys that have moved, by the key each moved to */
  readonly movedTo: ImmutableMap<string, string>;
  /** For a key others have moved to, all of its earlier keys */
  readonly earlier: ImmutableMap<string, readonly string[]>;
  /** By `trackKey` */
  readonly pumps: ImmutableMap<string, PumpWarning>;
  readonly names: ImmutableMap<StationId, Naming>;
  readonly facilities: ImmutableMap<StationId, Partial<Record<Facility, FacilityTally>>>;
  /** What charging costs, by charger and speed, and each key's history with it */
  readonly charging: ImmutableMap<string, Track<ChargeCost>>;
  readonly chargingHistory: ImmutableMap<string, KeyHistory>;
  /** Keys that have sent their one anonymous report */
  readonly usedPasses: ImmutableSet<string>;
}

export interface ApplyResult {
  state: ScoringState;
  accepted: PriceLine[];
  rejected: { line: PriceLine; reason: Rejection }[];
  awards: PointsAward[];
  /** The station's new state if its published prices changed, else null */
  station: StationState | null;
}

const PAYMENTS: readonly Payment[] = ['credit', 'cash'];

export function emptyState(): ScoringState {
  return {
    tracks: ImmutableMap(), history: ImmutableMap(), geohashes: ImmutableMap(), countries: ImmutableMap(), totals: ImmutableMap(), movedTo: ImmutableMap(), earlier: ImmutableMap(), names: ImmutableMap(), facilities: ImmutableMap(), pumps: ImmutableMap(),
    charging: ImmutableMap(), chargingHistory: ImmutableMap(), usedPasses: ImmutableSet(),
  };
}

/** Every key a person has used, given the one they use now. */
export function keysOf(state: ScoringState, pubkey: string): string[] {
  return [pubkey, ...(state.earlier.get(pubkey) ?? [])];
}

/** The key a person uses now, given any key they have used. */
export function currentKey(state: ScoringState, pubkey: string): string {
  let key = pubkey;
  for (let next = state.movedTo.get(key); next !== undefined; next = state.movedTo.get(key)) key = next;
  return key;
}

/**
 * Move everything one key has earned to another. From then on both are one person. Null when the move is not possible:
 * a key moves once, and cannot be moved to after it has moved away itself, so moves never go round in circles.
 */
export function applyMove(state: ScoringState, from: string, to: string): ScoringState | null {
  if (from === to || state.movedTo.has(from) || state.movedTo.has(to)) return null;
  const keys = [...(state.earlier.get(to) ?? []), from, ...(state.earlier.get(from) ?? [])];
  if (keys.length >= MAX_KEYS_PER_PERSON) return null;
  const [a, b] = [state.totals.get(from), state.totals.get(to)];
  let totals = state.totals.delete(from);
  if (a) totals = totals.set(to, { points: a.points + (b?.points ?? 0), accepted: a.accepted + (b?.accepted ?? 0) });
  return {
    ...state,
    totals,
    movedTo: state.movedTo.set(from, to),
    earlier: state.earlier.delete(from).set(to, keys),
  };
}

/**
 * Score one report. Does not change `state`. Callers pass reports in order of `createdAt`, then `id`, and have checked
 * the pass of an anonymous one.
 */
export function applyReport(state: ScoringState, reportAsSigned: Report, ctx: ScoringContext): ApplyResult {
  const person = (pubkey: string) => currentKey(state, pubkey);
  const anonymous = reportAsSigned.pass !== undefined;
  // A one-off key is nobody, whatever else it has signed.
  const report = { ...reportAsSigned, pubkey: anonymous ? reportAsSigned.pubkey : person(reportAsSigned.pubkey) };
  if (anonymous && state.usedPasses.has(report.pubkey)) {
    return { state, accepted: [], rejected: report.prices.map((line) => ({ line, reason: 'pass_used' })), awards: [], station: null };
  }
  const keys = keysOf(state, report.pubkey);
  let { tracks, history, geohashes, countries, totals, pumps } = state;
  const accepted: PriceLine[] = [];
  const rejected: ApplyResult['rejected'] = [];
  const awards: PointsAward[] = [];
  let isChanged = false;
  const country = countryOf(ctx.stations.get(report.stationId));

  for (const line of report.prices) {
    const key = trackKey(report.stationId, line.fuel, line.payment);
    const past = latestHistory(keys.flatMap((k) => history.get(`${key} ${k}`) ?? []));

    // People photograph the sign, then the pump, and get the receipt minutes later, which must not be too soon.
    const last = { receipt: past?.receiptAt, photo: past?.closeAt, sign: past?.acceptedAt }[line.evidence ?? 'sign'];
    const reason = judgeLine(report, line, ctx, last ?? null);
    if (reason) {
      rejected.push({ line, reason });
      continue;
    }
    accepted.push(line);

    const before = tracks.get(key);
    const warning = pumps.get(key);
    const entry = { value: line, observedAt: report.observedAt, createdAt: report.createdAt, reportId: report.id, reporter: report.pubkey, ...(anonymous && { anonymous }) };
    const result = follow(before, entry, past?.confirmedAt ?? null, { same: (a, b) => sameMills(a.mills, b.mills, country), age: freshness, person, wins: rank(entry, before, warning, country) });
    tracks = tracks.set(key, withoutWrong(result.track, entry, country));
    const [low, high] = priceBand(ctx.reference(ctx.stations.get(report.stationId)!.region, line.fuel, report.createdAt), country);
    // A warning says a station charges more than its pump shows. That takes someone who can be asked about it.
    const checked = anonymous ? warning : checkPump(entry, before, result.track, warning, { person, isPlausible: (mills) => mills >= low && mills <= high, country });
    pumps = checked ? pumps.set(key, checked) : pumps.delete(key);
    if (!anonymous) history = history.set(`${key} ${report.pubkey}`, {
      acceptedAt: report.createdAt,
      receiptAt: line.evidence === 'receipt' ? report.createdAt : (past?.receiptAt ?? null),
      closeAt: line.evidence !== 'sign' ? report.createdAt : (past?.closeAt ?? null),
      confirmedAt: result.confirmed ? report.createdAt : (past?.confirmedAt ?? null),
    });
    for (const a of result.awards) {
      if (a.pubkey !== ctx.scorerPubkey) awards.push({ ...a, stationId: report.stationId, fuel: line.fuel, payment: line.payment });
    }
    isChanged ||= changed(before, result.track) || checked !== warning;
  }

  // A pass is good for one report, whatever came of it.
  const usedPasses = anonymous ? state.usedPasses.add(report.pubkey) : state.usedPasses;
  if (accepted.length === 0) return { state: anonymous ? { ...state, usedPasses } : state, accepted, rejected, awards, station: null };

  const station = ctx.stations.get(report.stationId);
  if (station) {
    geohashes = geohashes.set(station.id, stationGeohash(station.lat, station.lon));
    countries = countries.set(station.id, country);
  }

  const add = (pubkey: string, points: number, reports: number) => {
    const t = totals.get(pubkey) ?? { points: 0, accepted: 0 };
    totals = totals.set(pubkey, { points: t.points + points, accepted: t.accepted + reports });
  };
  if (!anonymous) add(report.pubkey, 0, 1);
  for (const a of awards) add(a.pubkey, a.points, 0);

  const next = { ...state, tracks, history, geohashes, countries, totals, pumps, usedPasses };
  return { state: next, accepted, rejected, awards, station: isChanged ? stationState(next, report.stationId) : null };
}

export function stationState(state: ScoringState, id: StationId): StationState | null {
  const geohash = state.geohashes.get(id);
  if (geohash === undefined) return null;
  const prices = FUELS.flatMap((fuel) =>
    PAYMENTS.flatMap((payment) => {
      const current = state.tracks.get(trackKey(id, fuel, payment))?.current;
      if (!current) return [];
      const { value, ...rest } = current;
      return { ...value, ...rest };
    }),
  );
  const pumps = FUELS.flatMap((fuel) =>
    PAYMENTS.flatMap((payment) => {
      const warning = state.pumps.get(trackKey(id, fuel, payment));
      if (!warning) return [];
      const { pumpMills, paidMills, observedAt, reporters } = warning;
      return { fuel, payment, pumpMills, paidMills, observedAt, people: new Set(reporters.map((r) => currentKey(state, r))).size };
    }),
  );
  return { stationId: id, geohash, ...unitsIn(state.countries.get(id) ?? 'US'), prices, pumps };
}

export function totals(state: ScoringState): Map<string, { points: number; accepted: number }> {
  return new Map(state.totals);
}

function trackKey(id: StationId, fuel: Fuel, payment: Payment): string {
  return `${id} ${fuel} ${payment}`;
}
