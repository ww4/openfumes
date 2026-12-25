import { KIND_ZAP_RECEIPT, type PublishedClaim } from '@openfumes/protocol';
import { getSatoshisAmountFromBolt11, validateZapRequest } from 'nostr-tools/nip57';
import { verifyEvent, type Event } from 'nostr-tools/pure';

/**
 * Whether a NIP-57 receipt shows that a claim was paid. `providerPubkey` is the key that the server behind the
 * reporter's Lightning address signs receipts with. The receipt is that server's word that it was paid.
 */
export function validateZapReceipt(receipt: Event, claim: PublishedClaim, providerPubkey: string): boolean {
  if (receipt.kind !== KIND_ZAP_RECEIPT || receipt.pubkey !== providerPubkey || !verifyEvent(receipt)) return false;

  const description = value(receipt, 'description');
  const bolt11 = value(receipt, 'bolt11');
  if (!description || !bolt11 || value(receipt, 'p') !== claim.reporter) return false;

  let request: Event;
  let paid: number;
  try {
    if (validateZapRequest(description) !== null) return false; // also checks the signature
    request = JSON.parse(description) as Event;
    // A reward from a list may be paid with more, up to what the reporter's wallet takes at least.
    paid = getSatoshisAmountFromBolt11(bolt11);
    if (claim.list ? paid < claim.sats : paid !== claim.sats) return false;
  } catch {
    return false;
  }
  const amount = value(request, 'amount');
  return (
    value(request, 'e') === claim.id &&
    value(request, 'p') === claim.reporter &&
    (amount === undefined || amount === String(paid * 1000))
  );
}

/** What a receipt's invoice was for, or null when it does not say. */
export function paidSats(receipt: Event): number | null {
  try {
    const sats = getSatoshisAmountFromBolt11(value(receipt, 'bolt11') ?? '');
    return Number.isSafeInteger(sats) && sats > 0 ? sats : null;
  } catch {
    return null;
  }
}

/** The value of a tag that appears exactly once. */
function value(event: Event, name: string): string | undefined {
  const found = event.tags.filter((t) => t[0] === name);
  return found.length === 1 ? found[0]?.[1] : undefined;
}
