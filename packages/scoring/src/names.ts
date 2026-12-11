import { nameKey, type NameAward, type NameReport, type StationId } from '@openfumes/protocol';
import { NAME_CONFIRM_PEOPLE, NAME_LINKS_SHOWN, NAME_SUGGESTIONS_SHOWN, POINTS_NAME, POINTS_NAME_CONFIRM } from './constants.js';
import { currentKey, type ScoringState } from './state.js';
import type { NameVote } from './types.js';

/** What drivers say a station is called. */
export interface StationNaming {
  /** The name enough people agree on */
  name: string | null;
  /** Until there is one, the newest names given, and by whom */
  suggestions: { name: string; by: string; link: string | null }[];
  /** Pages given as evidence for the name, newest first */
  links: string[];
}

/**
 * Count one person's word for what a station is called. Each person has one vote per station, and a later one replaces
 * it. A name needs two people. Another name takes its place only when more people give that one.
 *
 * Whether the station needs a name is for the caller to check: names that have since reached OpenStreetMap must still
 * count when the scoring is replayed.
 */
export function applyName(state: ScoringState, report: NameReport): { state: ScoringState; awards: NameAward[] } {
  const person = (pubkey: string) => currentKey(state, pubkey);
  const voter = person(report.pubkey);
  const before = state.names.get(report.stationId);
  const key = nameKey(report.name);
  const vote: NameVote = { pubkey: voter, name: report.name, key, evidence: report.evidence, forOsm: report.forOsm, reportId: report.id };

  const votes = before?.votes ?? [];
  const mine = votes.filter((v) => person(v.pubkey) === voter);
  // Correcting the spelling or the evidence keeps the person's place as the one who named it first.
  const same = mine.find((v) => v.key === key);
  const next = same
    ? votes.flatMap((v) => (v === same ? { ...same, name: report.name, evidence: report.evidence, forOsm: report.forOsm } : mine.includes(v) ? [] : v))
    : [...votes.filter((v) => !mine.includes(v)), vote];

  const supporters = (k: string) => next.filter((v) => v.key === k);
  const current = before?.confirmed ?? null;
  const ours = supporters(key);
  const wins = ours.length >= NAME_CONFIRM_PEOPLE && (current === null || current === key || ours.length > supporters(current).length);
  const confirmed = wins ? key : current;

  const awards: NameAward[] = [];
  if (wins && !before?.paid) {
    const award = (v: NameVote, points: number, reason: NameAward['reason']): NameAward =>
      ({ pubkey: person(v.pubkey), reportId: v.reportId, stationId: report.stationId, points, reason });
    awards.push(award(ours[0]!, POINTS_NAME, 'station_name'), award(ours[1]!, POINTS_NAME_CONFIRM, 'name_confirmation'));
  }

  let { totals } = state;
  const add = (pubkey: string, points: number, accepted: number) => {
    const t = totals.get(pubkey) ?? { points: 0, accepted: 0 };
    totals = totals.set(pubkey, { points: t.points + points, accepted: t.accepted + accepted });
  };
  add(voter, 0, mine.length === 0 ? 1 : 0);
  for (const a of awards) add(a.pubkey, a.points, 0);

  const names = state.names.set(report.stationId, { votes: next, confirmed, paid: wins || (before?.paid ?? false), spelling: spell(supporters(confirmed ?? '')) ?? before?.spelling ?? null });
  return { state: { ...state, names, totals }, awards };
}

/** The spelling most people used, or the first of those used equally often. */
function spell(votes: NameVote[]): string | null {
  const counts = new Map<string, number>();
  for (const { name } of votes) counts.set(name, (counts.get(name) ?? 0) + 1);
  let best: string | null = null;
  for (const [name, count] of counts) if (best === null || count > counts.get(best)!) best = name;
  return best;
}

export function stationNaming(state: ScoringState, id: StationId): StationNaming {
  const naming = state.names.get(id);
  if (!naming) return { name: null, suggestions: [], links: [] };
  if (naming.confirmed !== null) {
    const links = naming.votes.filter((v) => v.key === naming.confirmed).flatMap((v) => linkOf(v) ?? []).reverse();
    return { name: naming.spelling, suggestions: [], links: [...new Set(links)].slice(0, NAME_LINKS_SHOWN) };
  }
  const suggestions = naming.votes.slice(-NAME_SUGGESTIONS_SHOWN).reverse().map((v) => ({ name: v.name, by: currentKey(state, v.pubkey), link: linkOf(v) }));
  return { name: null, suggestions, links: [] };
}

function linkOf({ evidence }: NameVote): string | null {
  return evidence.from === 'link' ? evidence.url : null;
}

/**
 * Every station with a name that enough people agree on, how many of them saw it on the sign, and how many agreed that
 * OpenStreetMap gets it.
 */
export function confirmedNames(state: ScoringState): { stationId: StationId; name: string; people: number; seen: number; forOsm: number }[] {
  return [...state.names].flatMap(([stationId, { confirmed, spelling, votes }]) => {
    if (confirmed === null || spelling === null) return [];
    const agree = votes.filter((v) => v.key === confirmed);
    const count = (some: NameVote[]) => new Set(some.map((v) => currentKey(state, v.pubkey))).size;
    return [{ stationId, name: spelling, people: count(agree), seen: count(agree.filter((v) => v.evidence.from === 'sign')), forOsm: count(agree.filter((v) => v.forOsm)) }];
  });
}
