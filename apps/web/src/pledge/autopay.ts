import { parsePledge } from '@openfumes/protocol';
import type { ClaimView } from '@openfumes/scorer/views';
import { AUTOPAY_DAILY_SATS } from '@openfumes/scoring';
import { get, set } from 'idb-keyval';
import type { Event } from 'nostr-tools/pure';
import { loadSetting, saveSetting } from '../settings.js';
import type { SettleOutcome } from './settle.js';

/**
 * When to pay a claim without asking. With neither of the first two set, it always asks. Keys are free, so a price that
 * a second key confirmed, or a key with many points, proves nothing unless that key also has days of reports behind it.
 */
export interface AutoPayRule {
  whenConfirmed: boolean;
  minPoints: number | null;
  /** The most to pay without asking in any 24 hours */
  dailySats: number;
}

export const DEFAULT_RULE: AutoPayRule = { whenConfirmed: false, minPoints: null, dailySats: AUTOPAY_DAILY_SATS };

type Facts = Pick<ClaimView, 'confirmedByEstablished' | 'reporterPoints' | 'reporterEstablished'>;

export function shouldAutoPay(rule: AutoPayRule, facts: Facts): boolean {
  return (rule.whenConfirmed && facts.confirmedByEstablished) ||
    (rule.minPoints !== null && facts.reporterEstablished && facts.reporterPoints >= rule.minPoints);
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
  /** The pledge as its author signed it, or null when the relay does not have it. Throws when it does not answer. */
  findPledge: (id: string) => Promise<Event | null>;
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

/** Whether a claim is what this person promised, going by the pledge they signed and not by the server's word. */
async function isOwed(claim: ClaimView, deps: AutoPayDeps): Promise<boolean> {
  try {
    const event = await deps.findPledge(claim.pledgeId);
    const pledge = event && event.id === claim.pledgeId ? parsePledge(event) : null; // also checks the signature
    if (!pledge?.ok) return false;
    const { pubkey, sats, stationId, fuel } = pledge.value;
    return (await deps.ownKeys()).has(pubkey) && sats === claim.sats && stationId === claim.stationId && (fuel === null || fuel === claim.price.fuel);
  } catch (error) {
    console.warn('Could not look up the pledge for a claim:', error);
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
