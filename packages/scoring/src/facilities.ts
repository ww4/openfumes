import { FACILITIES, type Facilities, type Facility, type FacilityReport, type StationId } from '@openfumes/protocol';
import { FACILITY_CONFIRM_PEOPLE } from './constants.js';
import { currentKey, type ScoringState } from './state.js';

/** One person's word on whether a station has something */
export interface FacilityVote {
  pubkey: string;
  has: boolean;
  forOsm: boolean;
  /** When they said it, in Unix seconds. Missing in votes from before it was kept. */
  at?: number;
}

/** What drivers say about one facility of a station */
export interface FacilityTally {
  votes: readonly FacilityVote[];
  /** What enough people agree on */
  confirmed: boolean | null;
}

/** What drivers say a station has. */
export interface StationFacilities {
  /** What enough people agree on */
  confirmed: Facilities;
  /** When someone last said what is confirmed, in Unix seconds */
  confirmedAt: Partial<Record<Facility, number>>;
  /** What people say that is not confirmed, newest first, and by whom */
  suggestions: { facility: Facility; has: boolean; by: string }[];
}

/**
 * Count one person's answers about a station. As with names, each person has one vote on each thing, a later one
 * replaces it, two people make it count, and the opposite takes its place only when more people say so. There are no
 * points for it, so nobody gains by making up answers.
 */
export function applyFacilities(state: ScoringState, report: FacilityReport): ScoringState {
  const person = (pubkey: string) => currentKey(state, pubkey);
  const voter = person(report.pubkey);
  let station = state.facilities.get(report.stationId) ?? {};
  for (const facility of FACILITIES) {
    const has = report.facilities[facility];
    if (has === undefined) continue;
    const before = station[facility];
    const votes = [...(before?.votes ?? []).filter((v) => person(v.pubkey) !== voter), { pubkey: voter, has, forOsm: report.forOsm, at: report.createdAt }];
    const people = (answer: boolean) => new Set(votes.filter((v) => v.has === answer).map((v) => person(v.pubkey))).size;
    const current = before?.confirmed ?? null;
    const wins = people(has) >= FACILITY_CONFIRM_PEOPLE && (current === null || current === has || people(has) > people(current));
    station = { ...station, [facility]: { votes, confirmed: wins ? has : current } };
  }
  return { ...state, facilities: state.facilities.set(report.stationId, station) };
}

export function stationFacilities(state: ScoringState, id: StationId): StationFacilities {
  const station = state.facilities.get(id) ?? {};
  const confirmed: Facilities = {};
  const confirmedAt: StationFacilities['confirmedAt'] = {};
  const suggestions: StationFacilities['suggestions'] = [];
  for (const facility of FACILITIES) {
    const tally = station[facility];
    if (!tally) continue;
    if (tally.confirmed !== null) {
      confirmed[facility] = tally.confirmed;
      confirmedAt[facility] = lastSaid(tally);
    }
    for (const { pubkey, has } of [...tally.votes].reverse()) {
      if (has !== tally.confirmed) suggestions.push({ facility, has, by: currentKey(state, pubkey) });
    }
  }
  return { confirmed, confirmedAt, suggestions };
}

/** When someone last said what is confirmed */
function lastSaid(tally: FacilityTally): number {
  return Math.max(0, ...tally.votes.filter((v) => v.has === tally.confirmed).map((v) => v.at ?? 0));
}

/** Everything that enough people agree on, and how many of them agreed that OpenStreetMap gets it. */
export function confirmedFacilities(state: ScoringState): { stationId: StationId; facility: Facility; has: boolean; people: number; forOsm: number; at: number }[] {
  return [...state.facilities].flatMap(([stationId, station]) =>
    FACILITIES.flatMap((facility) => {
      const tally = station[facility];
      if (!tally || tally.confirmed === null) return [];
      const agree = tally.votes.filter((v) => v.has === tally.confirmed);
      const count = (some: readonly FacilityVote[]) => new Set(some.map((v) => currentKey(state, v.pubkey))).size;
      return [{ stationId, facility, has: tally.confirmed, people: count(agree), forOsm: count(agree.filter((v) => v.forOsm)), at: lastSaid(tally) }];
    }),
  );
}
