import type { PledgeView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useState } from 'react';
import { getPledges } from '../api/client.js';
import { formatSats, FUEL_NAMES, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { cancelPledge } from './pledges.js';

/** Time for the scorer to take in a cancellation */
const SCORING_MS = 1500;

/** The person's open pledges. */
export function MyPledges({ identity }: { identity: Identity }) {
  const [open, setOpen] = useState<PledgeView[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => setOpen((await getPledges({ pledger: identity.pubkey })).data), [identity.pubkey]);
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

  if (open.length === 0) return null;
  return (
    <>
      <h3>Your open pledges</h3>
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
  );
}
