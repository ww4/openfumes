import type { ClaimView } from '@openfumes/scorer/views';
import { KIND_BOUNTY_LIST, KIND_PLEDGE, KIND_REPORT, KIND_ZAP_REQUEST } from '@openfumes/protocol';
import { config } from '../config.js';
import { ownKeys, type Identity } from '../identity/identity.js';
import { unixNow } from '../format.js';
import { publish } from '../outbox/publish.js';
import { getLightningAddress } from '../profile/lightning.js';
import { allRelays, ask } from '../relay/profile.js';
import { payInvoice, walletAnswers } from '../wallet/nwc.js';
import { forwardReceipt } from './receipt.js';
import { autoPay, type AutoPayRule } from './autopay.js';
import { invoicedSats, settleClaim, type SettleOutcome } from './settle.js';

/** Pay a claim from the connected wallet, and see that the payment is recognised. `mostSats` is as for `settleClaim`. */
export async function payClaim(identity: Identity, claim: ClaimView, mostSats?: number): Promise<SettleOutcome> {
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
    findRequests: async (pledgeId) => {
      const authors = [...new Set([identity.pubkey, ...(await ownKeys())])];
      const answers = await ask(config.relayUrls, { kinds: [KIND_ZAP_REQUEST], authors, '#q': [pledgeId] });
      // A device tells any of the relays, so only all of them together can say that none did.
      if (answers.length < config.relayUrls.length) throw new Error('A relay did not answer');
      return answers.flatMap((a) => a.events);
    },
    announce: async (request) => {
      if (!(await publish(request))) throw new Error('No relay took the payment request');
    },
    walletAnswers,
    payInvoice,
    relays: allRelays(),
    now: unixNow,
  }, mostSats);
  if (outcome === 'paid') forwardReceipt(claim.id);
  return outcome;
}

/** Pay a claim if the person's rule allows it without asking. Null when it is for them to decide. */
export function payIfAllowed(identity: Identity, claim: ClaimView, rule: AutoPayRule): Promise<SettleOutcome | null> {
  return autoPay(claim, rule, {
    findEvents: async (ids) => {
      const answers = await ask(config.relayUrls, { kinds: [KIND_PLEDGE, KIND_REPORT], ids });
      if (answers.length === 0) throw new Error('No relay answered');
      return answers.flatMap((a) => a.events);
    },
    findList: async (address) => {
      const [, pubkey = '', ...rest] = address.split(':');
      const d = rest.join(':');
      const answers = await ask(config.relayUrls, { kinds: [KIND_BOUNTY_LIST], authors: [pubkey], '#d': [d] });
      if (answers.length === 0) throw new Error('No relay answered');
      const found = answers.flatMap((a) => a.events).filter((e) => e.pubkey === pubkey && e.tags.some((t) => t[0] === 'd' && t[1] === d));
      return found.sort((a, b) => b.created_at - a.created_at)[0] ?? null;
    },
    ownKeys: async () => new Set([identity.pubkey, ...(await ownKeys())]),
    pay: (mostSats) => payClaim(identity, claim, mostSats),
    invoicedSats: () => invoicedSats(claim),
    now: unixNow,
  });
}
