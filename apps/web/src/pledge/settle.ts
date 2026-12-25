import type { ClaimView } from '@openfumes/scorer/views';
import { get, set } from 'idb-keyval';
import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_CLAIM, KIND_ZAP_REQUEST } from '@openfumes/protocol';
import { PaymentRefused } from '../wallet/nwc.js';

export type SettleOutcome =
  | 'paid'
  | 'no_address'
  | 'address_unreachable'
  | 'invoice_mismatch'
  /** The reporter's wallet takes no payment this small */
  | 'below_minimum'
  | 'pay_failed'
  /** The wallet did not answer when asked if it is there, so it was not asked to pay */
  | 'wallet_silent'
  /** The wallet was asked to pay and has not answered. The same invoice can be tried again after a while */
  | 'already_in_progress'
  /**
   * Only the person can tell whether it was paid: the wallet never answered and the invoice has expired, or it refused a
   * second try, which it also does when the first one went through
   */
  | 'check_wallet'
  /** Another device or browser of this person began to pay it. Only the person can tell what came of that */
  | 'other_device'
  /** The relay did not answer, so nobody can tell whether another device is paying */
  | 'server_unreachable';

export interface SettleDeps {
  lightningAddress: (pubkey: string) => Promise<string | null>;
  fetchJson: (url: string) => Promise<unknown>;
  decodeInvoice: (bolt11: string) => { satoshi: number; expiresAt: number } | null;
  sign: (template: EventTemplate) => Promise<Event>;
  /** This person's payment requests for a pledge, from any device. Throws when the relay does not answer. */
  findRequests: (pledgeId: string) => Promise<Event[]>;
  /** Show a payment request to this person's other devices. Throws when the relay does not take it. */
  announce: (request: Event) => Promise<void>;
  /** Whether the wallet is there. Asking has no effect on any payment */
  walletAnswers: () => Promise<boolean>;
  payInvoice: (bolt11: string) => Promise<{ preimage: string }>;
  /** Where the reporter's wallet service should publish its receipt */
  relays: string[];
  now: () => number;
}

/** What this browser knows about paying a pledge. Written before the wallet is asked to pay. */
interface Payment {
  /**
   * `ready`: there is an invoice, and the wallet was not asked. `sent`: it was asked and has not answered. `refused`: it
   * said no. `unsure`: it said no after an earlier try that it never answered. `elsewhere`: another device began to pay.
   * `cleared`: the person has looked and it was not paid.
   */
  state: 'ready' | 'sent' | 'refused' | 'unsure' | 'paid' | 'elsewhere' | 'cleared';
  bolt11: string;
  expiresAt: number;
  at: number;
  /** Whether the wallet once did not answer about this invoice, so that a refusal does not prove it was not paid */
  unanswered?: boolean;
  /** Payment requests that are no reason to stop: this browser's own, and those the person has looked into */
  known: string[];
  /** What the invoice is for, which can be more than the claim when a reward was rounded up. Missing in older records */
  sats?: number;
}

const RETRY_AFTER_S = 600;
// By pledge and not by claim, because a server that had to rebuild its records can pick another winner for a pledge.
const key = (pledgeId: string) => `pledge payment ${pledgeId}`;

type Claimed = Pick<ClaimView, 'id' | 'pledgeId'>;

async function load({ id, pledgeId }: Claimed): Promise<Payment | undefined> {
  // Payments were once kept by claim.
  const saved = (await get<Payment>(key(pledgeId))) ?? (await get<Payment>(`payment ${id}`));
  return saved && { ...saved, known: saved.known ?? [] };
}

/** What came of trying to pay, or null when this browser has not asked its wallet and knows of no other that did. */
export async function paymentState(claim: Claimed): Promise<'sent' | 'refused' | 'paid' | 'elsewhere' | null> {
  const state = (await load(claim))?.state ?? null;
  return state === 'ready' || state === 'cleared' ? null : state === 'unsure' ? 'sent' : state;
}

/**
 * Whether an expired invoice may have been paid after all, so that no new one may be asked for. What the person said while
 * it could still be paid does not settle that: a sleeping wallet can wake later and pay it. Records without `unanswered`
 * are from before it was kept.
 */
function inDoubt(payment: Payment, now: number): boolean {
  return payment.state === 'refused' && payment.unanswered !== false && now >= payment.expiresAt;
}

/** What is still open about a payment that was begun, also after a reload, and when it can be tried again. */
export async function openPayment(claim: Claimed, now: number): Promise<{ outcome: SettleOutcome; retryAt?: number } | null> {
  const payment = await load(claim);
  if (payment?.state === 'elsewhere') return { outcome: 'other_device' };
  if (payment && (payment.state === 'unsure' || inDoubt(payment, now))) return { outcome: 'check_wallet' };
  if (payment?.state !== 'sent') return null;
  const retryAt = payment.at + RETRY_AFTER_S;
  return now >= retryAt && now >= payment.expiresAt ? { outcome: 'check_wallet' } : { outcome: 'already_in_progress', retryAt };
}

/** Go on after the person has checked that their wallet did not pay. An invoice that can still be paid stays the only one. */
export async function forgetPayment(claim: Claimed, now: number): Promise<void> {
  const before = await load(claim);
  if (before?.bolt11 && now < before.expiresAt) {
    await set(key(claim.pledgeId), { ...before, state: 'refused', unanswered: true } satisfies Payment);
    return;
  }
  await set(key(claim.pledgeId), { state: 'cleared', bolt11: '', expiresAt: 0, at: 0, known: before?.known ?? [] } satisfies Payment);
}

/** Record that a claim was paid, after the person has seen the payment in their wallet. */
export async function markPaid(claim: Claimed, now: number): Promise<void> {
  const before = await load(claim);
  await set(key(claim.pledgeId), { bolt11: '', expiresAt: 0, at: now, known: [], ...before, state: 'paid' } satisfies Payment);
}

/**
 * What the invoice that this browser made for a claim is for, or null when it made none. A reward from a watch list can
 * be rounded up, so this is what counts against the list's limits, not the claim's own amount.
 */
export async function invoicedSats(claim: Claimed): Promise<number | null> {
  const payment = await load(claim);
  return payment?.bolt11 ? (payment.sats ?? null) : null;
}

let last: Promise<unknown> = Promise.resolve();

/**
 * Pay a claim from the pledger's wallet with a zap (NIP-57).
 *
 * A pledge must never be paid twice. In one browser, three things see to that: payments run one at a time, across tabs
 * where the browser supports it; each is recorded before the wallet is asked; and while the outcome is unknown, only the
 * same invoice is tried again, because an invoice can be paid once. A refusal ends that only if the wallet has answered
 * every time, since it also refuses an invoice that it has paid. Between a person's devices, each shows the others its
 * payment request on the relay and then looks for theirs, before it asks the wallet. When two do so at once, at least
 * one of them sees the other and leaves it to the person. The server's word that a claim is unpaid is not enough, since
 * it learns of a payment only from a receipt that may come late or never.
 *
 * `mostSats` is the most a reward from a watch list may be rounded up to. Paying without asking gives what the list
 * as its owner signed it allows and its monthly limit has room for. Left out, it is what the server says the list pays
 * at most, for a payment that the person looks at and starts themselves.
 */
export function settleClaim(claim: ClaimView, deps: SettleDeps, mostSats?: number): Promise<SettleOutcome> {
  const work = () => settle(claim, deps, mostSats);
  const run = last.then(async () => (navigator.locks ? await navigator.locks.request('openfumes-pay', work) : await work()));
  last = run.catch(() => {});
  return run;
}

async function settle(claim: ClaimView, deps: SettleDeps, mostSats: number | undefined): Promise<SettleOutcome> {
  const before = await load(claim);
  const now = deps.now();
  if (before?.state === 'paid') return 'paid';
  if (before?.state === 'elsewhere') return 'other_device';
  if (before && (before.state === 'unsure' || inDoubt(before, now))) return 'check_wallet';
  if (before?.state === 'sent') {
    if (now - before.at < RETRY_AFTER_S) return 'already_in_progress';
    if (now >= before.expiresAt) return 'check_wallet';
  }

  // Before anything is recorded, so that a wallet that sleeps leaves nothing in doubt.
  if (!(await deps.walletAnswers())) return before?.state === 'sent' ? 'already_in_progress' : 'wallet_silent';

  /** Stop if another device has begun to pay. */
  const others = async (known: string[], own: Payment | undefined): Promise<SettleOutcome | null> => {
    let found: string[];
    try {
      found = (await deps.findRequests(claim.pledgeId)).map((r) => r.id).filter((id) => !known.includes(id));
    } catch (error) {
      console.warn('Could not ask the relay about other devices:', error);
      return 'server_unreachable';
    }
    if (found.length === 0) return null;
    await set(key(claim.pledgeId), { bolt11: '', expiresAt: 0, at: now, ...own, state: 'elsewhere', known: [...known, ...found] } satisfies Payment);
    return 'other_device';
  };

  let payment: Payment;
  if (before && now < before.expiresAt && before.state !== 'ready') {
    payment = before; // the same invoice, which the other devices know of
  } else {
    const known = before?.known ?? [];
    const stop = await others(known, before);
    if (stop) return stop;
    const invoice = await requestInvoice(claim, deps, mostSats);
    if (typeof invoice === 'string') return invoice;
    payment = { state: 'ready', bolt11: invoice.bolt11, expiresAt: invoice.expiresAt, at: now, unanswered: false, known: [...known, invoice.request.id], sats: invoice.sats };
    await set(key(claim.pledgeId), payment);
    try {
      await deps.announce(invoice.request);
    } catch (error) {
      console.warn('Could not tell other devices about a payment:', error);
      return 'server_unreachable';
    }
  }
  const stop = await others(payment.known, payment);
  if (stop) return stop;
  const unanswered = before?.state === 'sent' || payment.unanswered !== false;
  payment = { ...payment, state: 'sent', at: deps.now(), unanswered };
  await set(key(claim.pledgeId), payment);
  try {
    await deps.payInvoice(payment.bolt11);
  } catch (error) {
    if (!(error instanceof PaymentRefused)) {
      console.warn('The wallet did not say whether it paid:', error);
      await set(key(claim.pledgeId), { ...payment, unanswered: true });
      return 'already_in_progress';
    }
    const unsure = unanswered || !error.certain;
    await set(key(claim.pledgeId), { ...payment, state: unsure ? 'unsure' : 'refused', unanswered: unsure });
    return unsure ? 'check_wallet' : 'pay_failed';
  }
  await set(key(claim.pledgeId), { ...payment, state: 'paid' });
  return 'paid';
}

async function requestInvoice(
  claim: ClaimView,
  deps: SettleDeps,
  mostSats: number | undefined,
): Promise<{ bolt11: string; expiresAt: number; request: Event; sats: number } | 'no_address' | 'address_unreachable' | 'invoice_mismatch' | 'below_minimum'> {
  let sats = claim.sats;
  let bolt11: unknown;
  let request: Event;
  try {
    const address = await deps.lightningAddress(claim.reporter);
    const [user, host] = address?.split('@') ?? [];
    if (!user || !host) return 'no_address';
    const service = ((await deps.fetchJson(`https://${host}/.well-known/lnurlp/${encodeURIComponent(user)}`)) ?? {}) as {
      callback?: string; allowsNostr?: boolean; nostrPubkey?: string; minSendable?: number;
    };
    if (!service.allowsNostr || !service.nostrPubkey || !service.callback?.startsWith('https://')) return 'no_address';
    // Some wallets take nothing below a minimum. A reward from a watch list is rounded up to it, within the list's most.
    const least = Math.ceil((typeof service.minSendable === 'number' ? service.minSendable : 0) / 1000);
    if (least > sats) {
      if (!claim.list || least > (mostSats ?? claim.listMaxSats ?? sats)) return 'below_minimum';
      sats = least;
    }
    const msats = sats * 1000;

    request = await deps.sign({
      kind: KIND_ZAP_REQUEST,
      created_at: deps.now(),
      content: '',
      tags: [['relays', ...deps.relays], ['amount', String(msats)], ['p', claim.reporter], ['e', claim.id], ['k', String(KIND_CLAIM)], ['q', claim.pledgeId]],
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
  if (!invoice || invoice.satoshi !== sats) return 'invoice_mismatch';
  return { bolt11: bolt11 as string, expiresAt: invoice.expiresAt, request, sats };
}
