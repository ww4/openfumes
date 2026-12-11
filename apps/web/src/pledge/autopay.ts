import { parsePledge, parseReport } from '@openfumes/protocol';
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
  /** Every key of this person */
  ownKeys: () => Promise<ReadonlySet<string>>;
  pay: () => Promise<SettleOutcome>;
  now: () => number;
}

const DAY_S = 86_400;
const SPENT = 'paid without asking';
interface Spent { pledgeId: string; sats: number; at: number }

/** After these the wallet has certainly paid nothing. */
const NOT_PAID: ReadonlySet<SettleOutcome> = new Set(['no_address', 'address_unreachable', 'invoice_mismatch', 'pay_failed', 'other_device', 'server_unreachable']);

/** Pay a claim if the rule allows it without asking. Null when it is for the person to decide. */
export async function autoPay(claim: ClaimView, rule: AutoPayRule, deps: AutoPayDeps): Promise<SettleOutcome | null> {
  if (!shouldAutoPay(rule, claim) || !(await isOwed(claim, deps))) return null;
  if (!(await reserve(claim, rule.dailySats, deps.now()))) return null;
  const outcome = await deps.pay();
  if (NOT_PAID.has(outcome)) await change((spent) => spent.filter((s) => s.pledgeId !== claim.pledgeId));
  return outcome;
}

/**
 * Whether a claim is what this person promised, to someone who reported that price, going by the pledge and the report
 * as they were signed and not by the server's word. Someone who has since moved to another key is left to the person.
 */
async function isOwed(claim: ClaimView, deps: AutoPayDeps): Promise<boolean> {
  try {
    const events = await deps.findEvents([claim.pledgeId, claim.reportId]);
    const signed = (id: string) => events.find((e) => e.id === id);
    const [pledgeEvent, reportEvent] = [signed(claim.pledgeId), signed(claim.reportId)];
    if (!pledgeEvent || !reportEvent) return false;
    const [pledge, report] = [parsePledge(pledgeEvent), parseReport(reportEvent)]; // these also check the signatures
    if (!pledge.ok || !report.ok) return false;
    const { pubkey, sats, stationId, fuel, createdAt, expiresAt } = pledge.value;
    const { price } = claim;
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
