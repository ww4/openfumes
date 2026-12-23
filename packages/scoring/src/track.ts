import { CONFIRM_REPEAT_S, CONFIRM_WINDOW_S, POINTS_BONUS, POINTS_CHANGE, POINTS_CONFIRM, STALENESS_MULTIPLIER } from './constants.js';
import type { AwardReason, PriceStatus } from '@openfumes/protocol';
import type { Freshness } from './types.js';

// How one price is followed over time. Gas prices and charging prices go by the same rules.

/** An accepted price with the report it came from. */
export interface Sighting<T> {
  value: T;
  observedAt: number;
  createdAt: number;
  reportId: string;
  reporter: string;
  /** Sent with a one-time pass, so nobody knows who it is from. It might be anyone, also someone who reports here by name. */
  anonymous?: boolean;
  /** The report earns nothing (trail.ts). Its price counts all the same. */
  held?: boolean;
}

/** What is known about one price: a fuel at a gas station, or a speed at a charger. */
export interface Track<T> {
  current: Sighting<T> & { status: PriceStatus };
  /** The sighting that started the current price run, and whether that run's bonus is settled */
  runStart: Sighting<T>;
  bonusSettled: boolean;
  /** Accepted sightings observed in the CONFIRM_WINDOW_S before the current price, including it */
  recent: readonly Sighting<T>[];
  /**
   * While the current sighting earned nothing: the newest one before it that could, or null when there was none. Rewards
   * for a station without a price go on from there, since nobody has won them yet.
   */
  earned?: Sighting<T> | null;
}

/** One key's history with one track. */
export interface KeyHistory {
  acceptedAt: number;
  /** When the last one with a receipt was accepted */
  receiptAt?: number | null;
  /** When the last one that was not from a sign was accepted */
  closeAt?: number | null;
  confirmedAt: number | null;
}

export interface TrackAward {
  pubkey: string;
  reportId: string;
  points: number;
  reason: AwardReason;
}

export interface TrackRules<T> {
  /** Whether two values are the same price */
  same: (a: T, b: T) => boolean;
  age: (observedAt: number, now: number) => Freshness;
  /** The key a person uses now, given any key they have used */
  person: (pubkey: string) => string;
  /** Whether this sighting becomes the current price, where something other than the time decides that */
  wins?: boolean | null;
}

/** Add one accepted sighting. `lastConfirmedAt` is when this person last earned points for confirming here. */
export function follow<T>(
  before: Track<T> | undefined,
  entry: Sighting<T>,
  lastConfirmedAt: number | null,
  { same, age, person, wins = null }: TrackRules<T>,
): { track: Track<T>; awards: TrackAward[]; confirmed: boolean } {
  const { createdAt: now, reporter } = entry;
  const award = (to: Sighting<T>, points: number, reason: AwardReason): TrackAward =>
    ({ pubkey: person(to.reporter), reportId: to.reportId, points, reason });

  // An expired price no longer counts as a current price: it earns change points and starts a new run.
  const oldAge = before ? age(before.current.observedAt, now) : 'expired';
  const live = oldAge === 'expired' ? undefined : before;
  const matches = live !== undefined && same(live.current.value, entry.value);
  // Two people by name are believed over one who cannot be asked or held to account, while what they said is fresh.
  const held = entry.anonymous === true && before?.current.status === 'confirmed' && oldAge === 'fresh' && !matches;
  const isNewest = before === undefined || (!held && (wins ?? isLater(entry, before.current)));

  const awards: TrackAward[] = [];
  let confirmed = false;
  if (entry.anonymous || entry.held) {
    // Nothing to give, or nobody to give it to.
  } else if (matches) {
    const repeat = lastConfirmedAt !== null && now - lastConfirmedAt < CONFIRM_REPEAT_S;
    if (person(live.current.reporter) !== reporter && !repeat) {
      awards.push(award(entry, POINTS_CONFIRM, 'confirmation'));
      confirmed = true;
    }
  } else if (isNewest) {
    awards.push(award(entry, POINTS_CHANGE * STALENESS_MULTIPLIER[oldAge], 'price_change'));
  }

  const current = isNewest ? entry : before.current;
  const continues = !isNewest || matches;
  const runStart = continues && before ? before.runStart : entry;
  let bonusSettled = continues && before ? before.bonusSettled : false;

  const recent = [...(before?.recent ?? []), entry].filter((s) => s.observedAt >= current.observedAt - CONFIRM_WINDOW_S);
  // An anonymous sighting never counts, since it could be from one of the others.
  const isConfirmed = new Set(recent.flatMap((s) => (!s.anonymous && same(s.value, current.value) ? [person(s.reporter)] : []))).size >= 2;
  if (isConfirmed && !bonusSettled) {
    if (!runStart.anonymous && !runStart.held) awards.push(award(runStart, POINTS_BONUS, 'confirmed_bonus'));
    bonusSettled = true;
  }
  const earned = current.held ? lastEarned(before, entry) : undefined;
  return {
    track: { current: { ...current, status: isConfirmed ? 'confirmed' : 'reported' }, runStart, bonusSettled, recent, ...(earned !== undefined && { earned }) },
    awards,
    confirmed,
  };
}

/** The newest sighting that could earn something, by when it was sent, with one more that may be it. */
function lastEarned<T>(before: Track<T> | undefined, entry: Sighting<T>): Sighting<T> | null {
  const known = before ? newestEarned(before) : null;
  return entry.held || (known && known.createdAt >= entry.createdAt) ? known : entry;
}

/** The sighting that says since when nobody has earned anything here */
export function newestEarned<T>(track: Track<T>): Sighting<T> | null {
  return track.current.held ? (track.earned ?? null) : track.current;
}

/** Whether a track shows something other than it did before. */
export function changed<T>(before: Track<T> | undefined, after: Track<T>): boolean {
  return before === undefined || before.current.reportId !== after.current.reportId || before.current.status !== after.current.status;
}

/** The last times any of one person's keys was used on a track. */
export function latestHistory(found: KeyHistory[]): KeyHistory | undefined {
  if (found.length < 2) return found[0];
  const confirmed = found.flatMap((h) => h.confirmedAt ?? []);
  const receipts = found.flatMap((h) => h.receiptAt ?? []);
  const close = found.flatMap((h) => h.closeAt ?? []);
  return {
    acceptedAt: Math.max(...found.map((h) => h.acceptedAt)),
    receiptAt: receipts.length > 0 ? Math.max(...receipts) : null,
    closeAt: close.length > 0 ? Math.max(...close) : null,
    confirmedAt: confirmed.length > 0 ? Math.max(...confirmed) : null,
  };
}

function isLater(a: Sighting<unknown>, b: Sighting<unknown>): boolean {
  if (a.observedAt !== b.observedAt) return a.observedAt > b.observedAt;
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  return a.reportId > b.reportId;
}
