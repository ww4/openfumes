import { useCallback, useEffect, useState } from 'react';
import { shortKey } from '../format.js';
import { earlierIdentities, type Identity } from '../identity/identity.js';
import { holdingsOf, moveAccount, type Holdings } from '../identity/move.js';

interface Earlier {
  identity: Identity;
  holdings: Holdings;
}

/** Offers to move what this browser's earlier keys hold to the key in use. */
export function EarlierKeys({ identity, onMoved }: { identity: Identity; onMoved: () => void }) {
  const [earlier, setEarlier] = useState<Earlier[]>([]);
  const [moved, setMoved] = useState(false);

  const load = useCallback(async () => {
    const found = await Promise.all(
      (await earlierIdentities(identity)).map(async (old) => ({ identity: old, holdings: await holdingsOf(old.pubkey).catch(() => null) })),
    );
    return found.filter((e): e is Earlier => e.holdings !== null);
  }, [identity]);
  useEffect(() => {
    let current = true;
    void load().then((found) => { if (current) setEarlier(found); });
    return () => { current = false; };
  }, [load]);

  if (earlier.length === 0 && !moved) return null;
  return (
    <>
      {moved && <p role="status" className="notice">Moved. Everything from your earlier account is on this one now.</p>}
      {earlier.map((e) => (
        <MoveCard
          key={e.identity.pubkey}
          earlier={e}
          to={identity}
          onMoved={() => {
            setMoved(true);
            setEarlier((all) => all.filter((x) => x !== e));
            onMoved();
          }}
        />
      ))}
    </>
  );
}

function describe({ points, accepted, winnings, pledges }: Holdings): string {
  const count = (n: number, one: string, many: string) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]);
  const parts = [
    ...(accepted > 0 ? [`${points} points`] : []),
    ...count(winnings, 'unpaid win', 'unpaid wins'),
    ...count(pledges, 'pledge', 'pledges'),
  ];
  return parts.length > 0 ? parts.join(', ') : 'a record of past pledges';
}

function MoveCard({ earlier: { identity: from, holdings }, to, onMoved }: { earlier: Earlier; to: Identity; onMoved: () => void }) {
  const [step, setStep] = useState<'offer' | 'confirm' | 'moving'>('offer');
  const [failed, setFailed] = useState(false);

  async function move() {
    setStep('moving');
    setFailed(false);
    try {
      await moveAccount(from, to);
      onMoved();
    } catch (error) {
      console.warn('The move did not finish:', error);
      setFailed(true);
      setStep('offer');
    }
  }

  return (
    <section className="claim" aria-label="Earlier account">
      <p><strong>You have {describe(holdings)} on an earlier account</strong></p>
      <p className="muted">{shortKey(from.pubkey)}</p>
      {step === 'offer' && (
        <>
          {failed && <p className="error" role="alert">The move did not finish. It is safe to try again.</p>}
          <button type="button" className="button" onClick={() => setStep('confirm')}>Move to this account</button>
        </>
      )}
      {step !== 'offer' && (
        <>
          <p>
            Everything goes to the account you are using now, and anything people owe you is paid to the Lightning address on it.
            From then on both accounts count as you. <strong>This cannot be undone, and anyone can see that the two accounts belong together.</strong>
          </p>
          <div className="actions">
            <button type="button" className="button" disabled={step === 'moving'} onClick={() => void move()}>{step === 'moving' ? 'Moving…' : 'Move it'}</button>
            <button type="button" className="button secondary" disabled={step === 'moving'} onClick={() => setStep('offer')}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}
