import type { ClaimView, PledgeView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useState } from 'react';
import { getClaims, getPledges } from '../api/client.js';
import { formatAge, formatSats, FUEL_NAMES, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { cancelPledge } from './pledges.js';

const PAID: Record<ClaimView['status'], string> = { paid: 'Paid', unpaid: 'Waiting for the pledger to pay', lapsed: 'Not paid after 14 days' };
/** Time for the scorer to take in a cancellation */
const SCORING_MS = 1500;

/** The person's open pledges, and the pledges their reports have won. */
export function MyPledges({ identity, onWon }: { identity: Identity; onWon: (waiting: boolean) => void }) {
  const [open, setOpen] = useState<PledgeView[]>([]);
  const [won, setWon] = useState<ClaimView[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const [pledges, claims] = await Promise.all([getPledges({ pledger: identity.pubkey }), getClaims({ reporter: identity.pubkey })]);
    setOpen(pledges.data);
    setWon(claims.data);
    onWon(claims.data.some((c) => c.status !== 'paid'));
  }, [identity.pubkey, onWon]);
  useEffect(() => { load().catch(() => {}); }, [load]);

  async function cancel(id: string) {
    setFailed(false);
    try {
      await cancelPledge(identity, id, unixNow);
      setTimeout(() => void load().catch(() => {}), SCORING_MS);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      {won.length > 0 && (
        <>
          <h2>Pledges you won</h2>
          <ul className="ledger">
            {won.map((c) => (
              <li key={c.id}>
                <span><strong>{formatSats(c.sats)}</strong> at {c.stationName}</span>
                <span className="muted">{PAID[c.status]}, won {formatAge(c.createdAt, unixNow())}</span>
              </li>
            ))}
          </ul>
          {won.some((c) => c.status !== 'paid') && <p><a href="#faq/rewards">Why am I not paid yet?</a></p>}
        </>
      )}
      {open.length > 0 && (
        <>
          <h2>Your open pledges</h2>
          <ul className="ledger">
            {open.map((p) => (
              <li key={p.id}>
                <span><strong>{formatSats(p.sats)}</strong> for {p.fuel ? FUEL_NAMES[p.fuel].toLowerCase() : 'any fuel'}</span>
                <button type="button" className="link" onClick={() => void cancel(p.id)}>Cancel</button>
              </li>
            ))}
          </ul>
          {failed && <p className="error" role="alert">It could not be cancelled. Try again in a moment.</p>}
        </>
      )}
    </>
  );
}
