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
