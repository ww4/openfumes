import { monthStart, parseBountyList, parseFacilities, parsePledge, parseReport } from '@openfumes/protocol';
import type { ClaimView } from '@openfumes/scorer/views';
import { AUTOPAY_DAILY_SATS } from '@openfumes/scoring';
import { get, set } from 'idb-keyval';
import type { Event } from 'nostr-tools/pure';
import { loadSetting, saveSetting } from '../settings.js';
import type { SettleOutcome } from './settle.js';

/**
 * When to pay a claim without asking. With neither of the first two set, it always asks. Keys are free, so either way
 * the reporter must be established, and so must whoever confirmed the price. Otherwise one old key could vouch for any
 * number of new ones.
 */
export interface AutoPayRule {
  whenConfirmed: boolean;
  minPoints: number | null;
  /** The most this browser pays without asking in any 24 hours */
  dailySats: number;
}

export const DEFAULT_RULE: AutoPayRule = { whenConfirmed: false, minPoints: null, dailySats: AUTOPAY_DAILY_SATS };

type Facts = Pick<ClaimView, 'confirmedByEstablished' | 'reporterPoints' | 'reporterEstablished'>;

export function shouldAutoPay(rule: AutoPayRule, facts: Facts): boolean {
  return facts.reporterEstablished &&
    ((rule.whenConfirmed && facts.confirmedByEstablished) || (rule.minPoints !== null && facts.reporterPoints >= rule.minPoints));
}

export function loadRule(): AutoPayRule {
  try {
    const saved = JSON.parse(loadSetting('autopay') ?? 'null') as Partial<AutoPayRule> | null;
    if (!saved) return DEFAULT_RULE;
    const { whenConfirmed, minPoints, dailySats } = saved;
    return {
      whenConfirmed: whenConfirmed === true,
      minPoints: isAmount(minPoints) ? minPoints : null,
      dailySats: isAmount(dailySats) ? dailySats : AUTOPAY_DAILY_SATS,
    };
  } catch {
    return DEFAULT_RULE; // unreadable, so ask every time
  }
}

export function saveRule(rule: AutoPayRule): void {
  saveSetting('autopay', JSON.stringify(rule));
}

const isAmount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

export interface AutoPayDeps {
  /** The pledge and the report as their authors signed them, where the relay has them. Throws when it does not answer. */
  findEvents: (ids: string[]) => Promise<Event[]>;
  /** The newest version of a watch list with a reward, by its address, or null. Throws when no relay answers. */
  findList: (address: string) => Promise<Event | null>;
  /** Every key of this person */
  ownKeys: () => Promise<ReadonlySet<string>>;
  /** `mostSats`: the most a reward may be rounded up to, for a wallet that takes nothing smaller */
  pay: (mostSats?: number) => Promise<SettleOutcome>;
  /** What the invoice made for this claim is for, or null when none was made */
  invoicedSats: () => Promise<number | null>;
  now: () => number;
}

const DAY_S = 86_400;
const SPENT = 'paid without asking';
interface Spent { pledgeId: string; sats: number; at: number }

/** After these the wallet has certainly paid nothing. */
const NOT_PAID: ReadonlySet<SettleOutcome> = new Set(['no_address', 'address_unreachable', 'invoice_mismatch', 'below_minimum', 'pay_failed', 'other_device', 'server_unreachable', 'wallet_silent']);

/** Pay a claim if the rule allows it without asking. Null when it is for the person to decide. */
export async function autoPay(claim: ClaimView, rule: AutoPayRule, deps: AutoPayDeps): Promise<SettleOutcome | null> {
  if (claim.list) return autoPayReward(claim, deps);
  if (!shouldAutoPay(rule, claim) || !(await isOwed(claim, deps))) return null;
  if (!(await reserve(claim, rule.dailySats, deps.now()))) return null;
  const outcome = await deps.pay();
  if (NOT_PAID.has(outcome)) await change((spent) => spent.filter((s) => s.pledgeId !== claim.pledgeId));
  return outcome;
}

/**
 * Whether a claim is what this person promised, to someone who reported that price or gave that answer, going by the pledge and the report
 * as they were signed and not by the server's word. Someone who has since moved to another key is left to the person.
 */
async function isOwed(claim: ClaimView, deps: AutoPayDeps): Promise<boolean> {
  try {
    const events = await deps.findEvents([claim.pledgeId, claim.reportId]);
    const signed = (id: string) => events.find((e) => e.id === id);
    const [pledgeEvent, reportEvent] = [signed(claim.pledgeId), signed(claim.reportId)];
    if (!pledgeEvent || !reportEvent) return false;
    const pledge = parsePledge(pledgeEvent); // this also checks the signature
    if (!pledge.ok) return false;
    const { pubkey, sats, stationId, fuel, facility, createdAt, expiresAt } = pledge.value;
    if (!(await deps.ownKeys()).has(pubkey) || sats !== claim.sats || stationId !== claim.stationId) return false;
    if (facility !== undefined || claim.settled) {
      // Won by settling a question: the answer is the reporter's, at this station, in the pledge's lifetime, and says what
      // the claim says it settled.
      const answer = parseFacilities(reportEvent);
      const { settled } = claim;
      if (!answer.ok || facility === undefined || settled?.facility !== facility) return false;
      return answer.value.pubkey === claim.reporter && answer.value.stationId === stationId &&
        answer.value.createdAt > createdAt && answer.value.createdAt < expiresAt && answer.value.facilities[facility] === settled.has;
    }
    const report = parseReport(reportEvent);
    const { price } = claim;
    if (!report.ok || !price) return false;
    return (await deps.ownKeys()).has(pubkey) && sats === claim.sats && stationId === claim.stationId && (fuel === null || fuel === price.fuel) &&
      report.value.pubkey === claim.reporter && report.value.stationId === stationId &&
      report.value.observedAt > createdAt && report.value.createdAt < expiresAt &&
      report.value.prices.some((p) => p.fuel === price.fuel && p.payment === price.payment && p.mills === price.mills);
  } catch (error) {
    console.warn('Could not look up what a claim is for:', error);
    return false;
  }
}

/** Take the amount from what may still be spent today. False when it does not fit. */
async function reserve({ pledgeId, sats }: ClaimView, limit: number, now: number): Promise<boolean> {
  let fits = false;
  await change((spent) => {
    const others = spent.filter((s) => s.at > now - DAY_S && s.pledgeId !== pledgeId);
    fits = others.reduce((sum, s) => sum + s.sats, 0) + sats <= limit;
    return fits ? [...others, { pledgeId, sats, at: now }] : spent;
  });
  return fits;
}

let last: Promise<unknown> = Promise.resolve();
/** Change the record one at a time, also across tabs where the browser supports it. */
function change(next: (spent: Spent[]) => Spent[]): Promise<void> {
  const work = async () => set(SPENT, next((await get<Spent[]>(SPENT)) ?? []));
  const run = last.then(async () => { await (navigator.locks ? navigator.locks.request('openfumes-spent', work) : work()); });
  last = run.catch(() => {});
  return run;
}

const REWARDS = 'rewards paid without asking';
interface RewardSpent { pledgeId: string; list: string; sats: number; at: number }

/**
 * Pay a reward from a watch list without asking, as turning the reward on agreed to, when the reporter is established
 * and the list as its owner signed it covers it. This browser also keeps to the list's monthly cap by its own count, so
 * that a server that got it wrong cannot spend more.
 *
 * The reporter's wallet service says what it takes at least, and a reward is rounded up to that. Anyone can run such a
 * service, so the rounding stops at the most the signed list pays at one station and at what is left of the monthly cap,
 * and what counts against the cap is what the invoice was for.
 */
async function autoPayReward(claim: ClaimView, deps: AutoPayDeps): Promise<SettleOutcome | null> {
  if (!claim.reporterEstablished) return null;
  const terms = await rewardTerms(claim, deps);
  if (terms === null) return null;
  const now = deps.now();
  let most = 0;
  await changeRewards((spent) => {
    const others = spent.filter((r) => r.at >= monthStart(now) - DAY_S * 31 && r.pledgeId !== claim.pledgeId);
    const thisMonth = others.filter((r) => r.list === claim.list && r.at >= monthStart(now)).reduce((sum, r) => sum + r.sats, 0);
    most = Math.min(terms.maxSats, terms.capSats - thisMonth);
    // Set aside the most it can come to, until the invoice says what it is.
    return most >= claim.sats ? [...others, { pledgeId: claim.pledgeId, list: claim.list!, sats: most, at: now }] : spent;
  });
  if (most < claim.sats) return null;
  const outcome = await deps.pay(most);
  if (NOT_PAID.has(outcome)) {
    await changeRewards((spent) => spent.filter((r) => r.pledgeId !== claim.pledgeId));
    return outcome;
  }
  const sats = await deps.invoicedSats().catch(() => null);
  if (sats !== null) await changeRewards((spent) => spent.map((r) => (r.pledgeId === claim.pledgeId ? { ...r, sats: Math.min(most, Math.max(claim.sats, sats)) } : r)));
  return outcome;
}

/** The list's monthly cap and the most it pays at one station, if the list as signed by this person pays this reward to someone who reported that price. */
async function rewardTerms(claim: ClaimView, deps: AutoPayDeps): Promise<{ capSats: number; maxSats: number } | null> {
  try {
    const [listEvent, events] = await Promise.all([deps.findList(claim.list!), deps.findEvents([claim.reportId])]);
    const reportEvent = events.find((e) => e.id === claim.reportId);
    if (!listEvent || !reportEvent) return null;
    const [list, report] = [parseBountyList(listEvent), parseReport(reportEvent)];
    if (!list.ok || !report.ok) return null;
    const keys = await deps.ownKeys();
    const { price } = claim;
    if (!price) return null;
    const owed = keys.has(list.value.pubkey) && !keys.has(claim.reporter) && list.value.stations.includes(claim.stationId) &&
      claim.sats <= list.value.maxSats && report.value.pubkey === claim.reporter && report.value.stationId === claim.stationId &&
      report.value.prices.some((p) => p.fuel === price.fuel && p.payment === price.payment && p.mills === price.mills);
    return owed ? { capSats: list.value.capSats, maxSats: list.value.maxSats } : null;
  } catch (error) {
    console.warn('Could not look up what a reward is for:', error);
    return null;
  }
}

let lastRewards: Promise<unknown> = Promise.resolve();
function changeRewards(next: (spent: RewardSpent[]) => RewardSpent[]): Promise<void> {
  const work = async () => set(REWARDS, next((await get<RewardSpent[]>(REWARDS)) ?? []));
  const run = lastRewards.then(async () => { await (navigator.locks ? navigator.locks.request('openfumes-rewards', work) : work()); });
  lastRewards = run.catch(() => {});
  return run;
}
