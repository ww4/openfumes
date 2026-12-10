import type { ClaimView } from '@openfumes/scorer/views';
import { del, get, set } from 'idb-keyval';
import type { Event, EventTemplate } from 'nostr-tools/pure';
import { AUTOPAY_MIN_POINTS } from '@openfumes/scoring';
import { KIND_CLAIM } from '@openfumes/protocol';
import { PaymentRefused } from '../wallet/nwc.js';

/** When to pay a claim without asking. With neither set, it always asks. */
export interface AutoPayRule {
  whenConfirmed: boolean;
  minPoints: number | null;
}

export const DEFAULT_RULE: AutoPayRule = { whenConfirmed: true, minPoints: AUTOPAY_MIN_POINTS };

export function shouldAutoPay(rule: AutoPayRule, facts: { confirmed: boolean; reporterPoints: number }): boolean {
  return (rule.whenConfirmed && facts.confirmed) || (rule.minPoints !== null && facts.reporterPoints >= rule.minPoints);
}

export type SettleOutcome =
  | 'paid'
  | 'no_address'
  | 'address_unreachable'
  | 'invoice_mismatch'
  | 'pay_failed'
  | 'already_in_progress'
  /** The wallet never answered and the invoice has expired: only the person can tell whether it was paid */
  | 'check_wallet';

export interface SettleDeps {
  lightningAddress: (pubkey: string) => Promise<string | null>;
  fetchJson: (url: string) => Promise<unknown>;
  decodeInvoice: (bolt11: string) => { satoshi: number; expiresAt: number } | null;
  sign: (template: EventTemplate) => Promise<Event>;
  payInvoice: (bolt11: string) => Promise<{ preimage: string }>;
  /** Where the reporter's wallet service should publish its receipt */
  relays: string[];
  now: () => number;
}

/** What this browser knows about paying a claim. Written before the wallet is asked to pay. */
interface Payment {
  /** `sent`: the wallet was asked and has not answered. `refused`: it said no. */
  state: 'sent' | 'refused' | 'paid';
  bolt11: string;
  expiresAt: number;
  at: number;
}

const RETRY_AFTER_S = 600;
const key = (claimId: string) => `payment ${claimId}`;

export async function paymentState(claimId: string): Promise<Payment['state'] | null> {
  return (await get<Payment>(key(claimId)))?.state ?? null;
}

/** Forget a payment attempt, after the person has checked that their wallet did not pay. */
export function forgetPayment(claimId: string): Promise<void> {
  return del(key(claimId));
}

/** Record that a claim was paid, after the person has seen the payment in their wallet. */
export async function markPaid(claimId: string, now: number): Promise<void> {
  const before = await get<Payment>(key(claimId));
  await set(key(claimId), { bolt11: '', expiresAt: 0, at: now, ...before, state: 'paid' } satisfies Payment);
}

let last: Promise<unknown> = Promise.resolve();

/**
 * Pay a claim from the pledger's wallet with a zap (NIP-57).
 *
 * A claim must never be paid twice. Three things see to that: payments run one at a time, across tabs where the
 * browser supports it; each is recorded before the wallet is asked; and while the outcome is unknown, only the same
 * invoice is tried again, because an invoice can be paid once. The server is not asked, since it learns of a payment
 * only from a receipt that may come late or never.
 */
export function settleClaim(claim: ClaimView, deps: SettleDeps): Promise<SettleOutcome> {
  const work = () => settle(claim, deps);
  const run = last.then(async () => (navigator.locks ? await navigator.locks.request('openfumes-pay', work) : await work()));
  last = run.catch(() => {});
  return run;
}

async function settle(claim: ClaimView, deps: SettleDeps): Promise<SettleOutcome> {
  const before = await get<Payment>(key(claim.id));
  const now = deps.now();
  if (before?.state === 'paid') return 'paid';
  if (before?.state === 'sent') {
    if (now - before.at < RETRY_AFTER_S) return 'already_in_progress';
    if (now >= before.expiresAt) return 'check_wallet';
  }
  const invoice = before && now < before.expiresAt ? before : await requestInvoice(claim, deps);
  if (typeof invoice === 'string') return invoice;

  const payment: Payment = { state: 'sent', bolt11: invoice.bolt11, expiresAt: invoice.expiresAt, at: now };
  await set(key(claim.id), payment);
  try {
    await deps.payInvoice(payment.bolt11);
  } catch (error) {
    if (!(error instanceof PaymentRefused)) {
      console.warn('The wallet did not say whether it paid:', error);
      return 'already_in_progress';
    }
    await set(key(claim.id), { ...payment, state: 'refused' });
    return 'pay_failed';
  }
  await set(key(claim.id), { ...payment, state: 'paid' });
  return 'paid';
}

async function requestInvoice(
  claim: ClaimView,
  deps: SettleDeps,
): Promise<{ bolt11: string; expiresAt: number } | 'no_address' | 'address_unreachable' | 'invoice_mismatch'> {
  const msats = claim.sats * 1000;
  let bolt11: unknown;
  try {
    const address = await deps.lightningAddress(claim.reporter);
    const [user, host] = address?.split('@') ?? [];
    if (!user || !host) return 'no_address';
    const service = ((await deps.fetchJson(`https://${host}/.well-known/lnurlp/${encodeURIComponent(user)}`)) ?? {}) as {
      callback?: string; allowsNostr?: boolean; nostrPubkey?: string;
    };
    if (!service.allowsNostr || !service.nostrPubkey || !service.callback?.startsWith('https://')) return 'no_address';

    const request = await deps.sign({
      kind: 9734,
      created_at: deps.now(),
      content: '',
      tags: [['relays', ...deps.relays], ['amount', String(msats)], ['p', claim.reporter], ['e', claim.id], ['k', String(KIND_CLAIM)]],
    });
    const url = new URL(service.callback);
    url.searchParams.set('amount', String(msats));
    url.searchParams.set('nostr', JSON.stringify(request));
    bolt11 = ((await deps.fetchJson(url.href)) as { pr?: unknown } | null)?.pr;
  } catch (error) {
    console.warn('Could not get an invoice:', error);
    return 'address_unreachable';
  }
  const invoice = typeof bolt11 === 'string' ? deps.decodeInvoice(bolt11) : null;
  if (!invoice || invoice.satoshi !== claim.sats) return 'invoice_mismatch';
  return { bolt11: bolt11 as string, expiresAt: invoice.expiresAt };
}
