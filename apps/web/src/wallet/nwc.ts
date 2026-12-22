import { del, get, set } from 'idb-keyval';

const KEY = 'wallet-connection';

/** The wallet answered that it will not or could not make the payment. Any other error leaves the outcome unknown. */
export class PaymentRefused extends Error {}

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
    const answer = await Promise.race([client.getBudget(), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 15_000))]);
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
        await client.getInfo();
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

/** Pay an invoice from the connected wallet. */
export async function payInvoice(bolt11: string): Promise<{ preimage: string }> {
  const uri = await get<string>(KEY);
  if (!uri) throw new PaymentRefused('No wallet is connected');
  const { NWCClient, Nip47WalletError } = await import('@getalby/sdk/nwc');
  const client = new NWCClient({ nostrWalletConnectUrl: uri });
  try {
    const { preimage } = await client.payInvoice({ invoice: bolt11 });
    return { preimage };
  } catch (error) {
    if (error instanceof Nip47WalletError) throw new PaymentRefused(error.message);
    throw error;
  } finally {
    client.close();
  }
}
