import { countryPricedIn } from '@openfumes/protocol';
import type { ClaimView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { formatSats, fuelWord, unixNow } from '../format.js';
import { Person } from '../ui/Person.js';
import { Price } from '../ui/Price.js';
import type { SettleOutcome } from './settle.js';

const MESSAGES: Partial<Record<SettleOutcome, string>> = {
  no_address: 'They have no Lightning address yet, so they cannot be paid. The claim stays open for them to add one.',
  address_unreachable: 'Their wallet service did not answer. Nothing was paid. Try again later.',
  invoice_mismatch: 'Their wallet service asked for a different amount, so nothing was paid.',
  below_minimum: 'Their wallet takes no payment this small, so nothing was paid. The claim stays open.',
  pay_failed: 'Your wallet did not make the payment. Check its balance and spending limit, then try again.',
  wallet_silent: 'Your wallet did not answer, so nothing was paid.',
  server_unreachable: 'The server did not answer, so nothing was paid. Another device of yours might be paying this. Try again later.',
};

interface Props {
  claim: ClaimView;
  outcome: SettleOutcome | null;
  /** When a payment that the wallet did not answer can be tried again, in seconds */
  retryAt?: number | undefined;
  walletConnected: boolean;
  /** Whether the wallet answers right now. It is not asked to pay until it does */
  wallet: 'ready' | 'checking' | 'unavailable';
  onPay: () => Promise<void>;
  onResolve: (wasPaid: boolean) => Promise<void>;
  onConnect: () => void;
}

/** One claim the person has to decide on. */
export function ClaimPrompt({ claim, outcome, retryAt = 0, walletConnected, wallet, onPay, onResolve, onConnect }: Props) {
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [now, setNow] = useState(unixNow);
  const wait = outcome === 'already_in_progress' && now < retryAt;
  useEffect(() => {
    setNow(unixNow());
    const left = retryAt - unixNow();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(unixNow()), left * 1000 + 500);
    return () => clearTimeout(timer);
  }, [retryAt]);
  if (hidden) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const sats = formatSats(claim.sats);
  return (
    <section className="claim" aria-label={`Claim for ${sats}`}>
      <p><strong>Pay {sats} to <Person pubkey={claim.reporter} /></strong></p>
      {claim.list && <p className="muted">A reward from one of your watch lists.</p>}
      {claim.price ? (
        <p>
          They reported {fuelWord(claim.price.fuel)} at <Price mills={claim.price.mills} country={countryPricedIn(claim.price) ?? 'US'} /> at {claim.stationName}.{' '}
          {claim.confirmed ? 'A second person reported the same price.' : 'Nobody else has confirmed it yet.'}
        </p>
      ) : claim.settled && (
        <p>
          They were the second driver to say that semi trucks {claim.settled.has ? 'can' : 'cannot'} fill up at {claim.stationName}, which
          settled it.
        </p>
      )}
      {claim.status === 'lapsed' && <p className="muted">This is more than 14 days old and counts as unpaid on your record until you pay it.</p>}

      {outcome === 'already_in_progress' && !busy ? (
        <>
          <p className="error" role="status">Your wallet has not answered, so we can't tell if this was paid.</p>
          <p>Look in your wallet for a payment of {sats}. If it isn't there, open your wallet app and try again here. That can't pay twice, but sending the sats yourself could.</p>
          {wait && <p>You can try again at {new Date(retryAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, in case your wallet is still paying.</p>}
          <p><a href="#faq/wallet-silent">Why doesn't my wallet answer?</a></p>
          <div className="actions">
            <button type="button" className="button" disabled={wait || !walletConnected || wallet !== 'ready'} onClick={() => void run(onPay)}>Try again</button>
            <button type="button" className="button secondary" onClick={() => void run(() => onResolve(true))}>It was paid</button>
          </div>
          {!walletConnected && <button type="button" className="link" onClick={onConnect}>Connect a wallet to try again</button>}
        </>
      ) : outcome === 'check_wallet' || outcome === 'other_device' ? (
        <>
          <p className="error" role="status">{outcome === 'check_wallet' ? "We can't tell if your wallet paid this." : 'Another device or browser of yours began to pay this.'} Look in your wallet for a payment of {sats}.</p>
          <div className="actions">
            <button type="button" className="button" disabled={busy} onClick={() => void run(() => onResolve(true))}>It was paid</button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => void run(() => onResolve(false))}>It was not paid</button>
          </div>
        </>
      ) : (
        <>
          {outcome && MESSAGES[outcome] && !busy && <p className="error" role="status">{MESSAGES[outcome]}</p>}
          {walletConnected ? (
            <div className="actions">
              <button type="button" className="button" disabled={busy || wallet !== 'ready'} onClick={() => void run(onPay)}>{busy ? 'Paying…' : wallet === 'checking' ? 'Checking your wallet…' : outcome === 'wallet_silent' ? 'Try again' : 'Pay'}</button>
              <button type="button" className="button secondary" disabled={busy} onClick={() => setHidden(true)}>Not now</button>
            </div>
          ) : (
            <button type="button" className="button" onClick={onConnect}>Connect a wallet to pay</button>
          )}
        </>
      )}
    </section>
  );
}
