import type { ClaimView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getClaims } from '../api/client.js';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { hasConnection } from '../wallet/nwc.js';
import { loadRule } from './autopay.js';
import { payClaim, payIfAllowed } from './pay.js';
import { forgetPayment, markPaid, openPayment, paymentState, type SettleOutcome } from './settle.js';

const CHECK_MS = 5 * 60_000;

export interface OwedClaim {
  claim: ClaimView;
  /** What came of the last attempt to pay it, if there was one */
  outcome: SettleOutcome | null;
  /** When a payment that the wallet did not answer can be tried again, in seconds */
  retryAt?: number | undefined;
}

/** The claims a person still has to pay. Pays those their rule allows, and leaves the rest for them to decide. */
export function useOwedClaims(identity: Identity | null) {
  const [owed, setOwed] = useState<OwedClaim[]>([]);
  const outcomes = useRef(new Map<string, SettleOutcome>());
  const running = useRef(false);

  const refresh = useCallback(async () => {
    if (!identity || running.current) return;
    running.current = true;
    try {
      const { data, fromCache } = await getClaims({ pledger: identity.pubkey });
      const unpaid = data.filter((c) => c.status !== 'paid');
      const mayPay = !fromCache && (await hasConnection());
      const rule = loadRule();
      const left: OwedClaim[] = [];
      for (const claim of unpaid) {
        // Only a claim that was never tried is paid without asking.
        if (mayPay && claim.status === 'unpaid' && (await paymentState(claim)) === null) {
          const outcome = await payIfAllowed(identity, claim, rule);
          if (outcome) outcomes.current.set(claim.id, outcome);
        }
        if ((await paymentState(claim)) === 'paid') continue;
        const begun = await openPayment(claim, unixNow());
        left.push({ claim, outcome: begun?.outcome ?? outcomes.current.get(claim.id) ?? null, retryAt: begun?.retryAt });
      }
      setOwed(left);
    } catch (error) {
      console.warn('Could not check for claims to pay:', error);
    } finally {
      running.current = false;
    }
  }, [identity]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), CHECK_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const attempt = async (claim: ClaimView) => {
    if (!identity) return;
    outcomes.current.set(claim.id, await payClaim(identity, claim));
    await refresh();
  };
  return {
    owed,
    pay: attempt,
    /** The person's answer after checking their wallet */
    resolve: async (claim: ClaimView, wasPaid: boolean) => {
      outcomes.current.delete(claim.id);
      await (wasPaid ? markPaid(claim, unixNow()) : forgetPayment(claim, unixNow()));
      await refresh();
    },
  };
}
