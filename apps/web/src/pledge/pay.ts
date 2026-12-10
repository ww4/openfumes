import type { ClaimView } from '@openfumes/scorer/views';
import type { Identity } from '../identity/identity.js';
import { unixNow } from '../format.js';
import { getLightningAddress } from '../profile/lightning.js';
import { allRelays } from '../relay/profile.js';
import { loadSetting, saveSetting } from '../settings.js';
import { payInvoice } from '../wallet/nwc.js';
import { forwardReceipt } from './receipt.js';
import { DEFAULT_RULE, settleClaim, type AutoPayRule, type SettleOutcome } from './settle.js';

/** Pay a claim from the connected wallet, and see that the payment is recognised. */
export async function payClaim(identity: Identity, claim: ClaimView): Promise<SettleOutcome> {
  const { decodeInvoice } = await import('@getalby/lightning-tools/bolt11');
  const outcome = await settleClaim(claim, {
    lightningAddress: getLightningAddress,
    fetchJson: async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
      return res.json();
    },
    decodeInvoice: (bolt11) => {
      const invoice = decodeInvoice(bolt11);
      // An invoice without an expiry lasts an hour (BOLT 11).
      return invoice && { satoshi: invoice.millisatoshi / 1000, expiresAt: invoice.timestamp + (invoice.expiry ?? 3600) };
    },
    sign: (template) => identity.sign(template),
    payInvoice,
    relays: allRelays(),
    now: unixNow,
  });
  if (outcome === 'paid') forwardReceipt(claim.id);
  return outcome;
}

export function loadRule(): AutoPayRule {
  try {
    const saved = JSON.parse(loadSetting('autopay') ?? 'null') as Partial<AutoPayRule> | null;
    if (!saved) return DEFAULT_RULE;
    const { whenConfirmed, minPoints } = saved;
    return { whenConfirmed: whenConfirmed === true, minPoints: typeof minPoints === 'number' && minPoints >= 0 ? minPoints : null };
  } catch {
    return { whenConfirmed: false, minPoints: null }; // unreadable, so ask every time
  }
}

export function saveRule(rule: AutoPayRule): void {
  saveSetting('autopay', JSON.stringify(rule));
}
