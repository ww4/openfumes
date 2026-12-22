import { del, get, set } from 'idb-keyval';
import { ask } from '../relay/profile.js';

const KEY = 'wallet-connection';

/** The wallet answered with an error. Any other error leaves the outcome unknown. */
export class PaymentRefused extends Error {
  /** `certain`: it never began to pay. A payment that failed or timed out for the wallet can still go through. */
  constructor(message: string, readonly certain = true) {
    super(message);
  }
}

/** Errors (NIP-47) that say the wallet did not begin */
const NOT_BEGUN = new Set(['RATE_LIMITED', 'NOT_IMPLEMENTED', 'INSUFFICIENT_BALANCE', 'QUOTA_EXCEEDED', 'RESTRICTED', 'UNAUTHORIZED', 'UNSUPPORTED_ENCRYPTION']);

/** Longer than the wallet library waits by itself for a connection and an answer */
const INFO_TIMEOUT_MS = 30_000;
const PAY_TIMEOUT_MS = 100_000;

/** Give up on the wallet library, which never finishes when it cannot read the wallet's answer. That is no refusal. */
function within<T>(ms: number, answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([answer, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
}

/** Keep a Nostr Wallet Connect link in this browser. It can spend from the wallet, so it is never sent anywhere. */
export async function saveConnection(uri: string): Promise<void> {
  const { NWCClient } = await import('@getalby/sdk/nwc');
  if (!/^nostr\+walletconnect:\/\//.test(uri.trim())) throw new Error('Not a wallet connection');
  NWCClient.parseWalletConnectUrl(uri.trim(), true); // throws when parts are missing
  await set(KEY, uri.trim());
}

export async function hasConnection(): Promise<boolean> {
  return (await get<string>(KEY)) !== undefined;
}

export function clearConnection(): Promise<void> {
  return del(KEY);
}

/** What the wallet lets this connection spend, as far as it says. */
export type Budget =
  | { kind: 'limited'; totalSats: number; usedSats: number; renewal: string; renewsAt: number | null }
  /** The wallet says there is none */
  | { kind: 'unlimited' }
  /** The wallet cannot be asked, or did not answer */
  | { kind: 'unknown' };

/** Ask the wallet how much this connection may spend (NIP-47 `get_budget`). Never throws. */
export async function readBudget(): Promise<Budget> {
  const uri = await get<string>(KEY);
  if (!uri) return { kind: 'unknown' };
  const { NWCClient } = await import('@getalby/sdk/nwc');
  const client = new NWCClient({ nostrWalletConnectUrl: uri });
  try {
    const answer = await within(15_000, client.getBudget());
    if (!('total_budget' in answer)) return { kind: 'unlimited' };
    // NIP-47 gives millisats.
    return {
      kind: 'limited', totalSats: Math.floor(answer.total_budget / 1000), usedSats: Math.floor(answer.used_budget / 1000),
      renewal: answer.renewal_period, renewsAt: answer.renews_at ?? null,
    };
  } catch {
    return { kind: 'unknown' };
  } finally {
    client.close();
  }
}

/**
 * Whether the wallet is there to be asked. Some wallets run on a phone and sleep. Asked before a payment, because a
 * payment request that nobody answers leaves it unknown whether it was paid, and this does not. Never throws.
 */
export async function walletAnswers(): Promise<boolean> {
  const uri = await get<string>(KEY);
  if (!uri) return true; // payInvoice says what is wrong
  const { NWCClient, Nip47WalletError } = await import('@getalby/sdk/nwc');
  const client = new NWCClient({ nostrWalletConnectUrl: uri });
  try {
    // The first question can wake a wallet that then misses it.
    for (let tries = 0; tries < 2; tries++) {
      try {
        await within(INFO_TIMEOUT_MS, client.getInfo());
        return true;
      } catch (error) {
        if (error instanceof Nip47WalletError) return true; // it will not say, but it is there
      }
    }
    return false;
  } finally {
    client.close();
  }
}

/** Where a request to the wallet gets lost, if it does */
export type WalletCheck =
  | { kind: 'ready' }
  /** It answers, but this connection may not pay */
  | { kind: 'cannot_pay' }
  /** No relay that carries messages to the wallet can be reached from here */
  | { kind: 'relay_silent'; relays: string[] }
  /** The relay works and the wallet does not answer. `lastSeen` is when it last announced itself there, in seconds */
  | { kind: 'wallet_silent'; relays: string[]; lastSeen: number | null };

/** Try the connection without paying anything. Never throws while there is a connection. */
export async function checkWallet(): Promise<WalletCheck> {
  const uri = await get<string>(KEY);
  if (!uri) throw new Error('No wallet is connected');
  const { NWCClient, Nip47WalletError } = await import('@getalby/sdk/nwc');
  const { relayUrls, walletPubkey } = NWCClient.parseWalletConnectUrl(uri, true);
  const relays = relayUrls.map((url) => new URL(url).host);
  // A wallet announces itself on the relay (kind 13194), and many do so each time they start.
  const answers = await ask(relayUrls, { kinds: [13194], authors: [walletPubkey] });
  if (answers.length === 0) return { kind: 'relay_silent', relays };
  const client = new NWCClient({ nostrWalletConnectUrl: uri });
  try {
    // The first question can wake a wallet that then misses it.
    const { methods } = await within(INFO_TIMEOUT_MS, client.getInfo()).catch((error: unknown) => {
      if (error instanceof Nip47WalletError) throw error;
      return within(INFO_TIMEOUT_MS, client.getInfo());
    });
    return { kind: methods.includes('pay_invoice') ? 'ready' : 'cannot_pay' };
  } catch (error) {
    if (error instanceof Nip47WalletError) return { kind: 'ready' }; // it only will not say what it can do
    const seen = answers.flatMap((a) => a.events.map((e) => e.created_at));
    return { kind: 'wallet_silent', relays, lastSeen: seen.length > 0 ? Math.max(...seen) : null };
  } finally {
    client.close();
  }
}

/** Pay an invoice from the connected wallet. */
export async function payInvoice(bolt11: string): Promise<{ preimage: string }> {
  const uri = await get<string>(KEY);
  if (!uri) throw new PaymentRefused('No wallet is connected');
  const { NWCClient, Nip47WalletError } = await import('@getalby/sdk/nwc');
  const client = new NWCClient({ nostrWalletConnectUrl: uri });
  try {
    const { preimage } = await within(PAY_TIMEOUT_MS, client.payInvoice({ invoice: bolt11 }));
    return { preimage };
  } catch (error) {
    if (error instanceof Nip47WalletError) throw new PaymentRefused(error.message, NOT_BEGUN.has(error.code));
    throw error;
  } finally {
    client.close();
  }
}
