import type { PledgeView, StationView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useState } from 'react';
import { getPledges } from '../api/client.js';
import { formatSats, fuelWord, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { cancelPledge } from './pledges.js';

/** Time for the scorer to take in a cancellation */
const SCORING_MS = 1500;

/** The person's open pledges. */
export function MyPledges({ identity, onShowStation }: { identity: Identity; onShowStation: (station: StationView) => void }) {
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
            <span>
              <strong>{formatSats(p.sats)}</strong> for {p.facility === 'trucks' ? 'an answer on whether semis can fill up' : p.fuel ? fuelWord(p.fuel) : 'any fuel'} at{' '}
              {p.station ? (
                <button type="button" className="link" onClick={() => onShowStation(p.station!)}>{p.station.name}</button>
              ) : (
                'a station that is no longer on the map'
              )}
              <br />
              <span className="row-detail">Ends {new Date(p.expiresAt * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
            </span>
            <button type="button" className="link" onClick={() => void cancel(p.id)}>Cancel</button>
          </li>
        ))}
      </ul>
      {failed && <p className="error" role="alert">It could not be cancelled. Try again in a moment.</p>}
    </>
  );
}
