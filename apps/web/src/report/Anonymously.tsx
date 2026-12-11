import { PASS_MIN_DAYS } from '@openfumes/scoring';
import { useEffect, useState } from 'react';
import { countPasses, getPasses } from '../anonymous/passes.js';
import { ApiError, getReporter } from '../api/client.js';
import type { Identity } from '../identity/identity.js';
import { loadSetting, saveSetting } from '../settings.js';

const CHOICE = 'anonymous';

interface Props {
  identity: Identity;
  checked: boolean;
  onChange: (checked: boolean) => void;
  now: () => number;
}

/** The choice to send a report with a one-time pass. Remembered, so nobody gives their name by forgetting it. */
export function Anonymously({ identity, checked, onChange, now }: Props) {
  const [passes, setPasses] = useState<number | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const wanted = loadSetting(CHOICE) === 'yes';

  const count = async () => {
    const left = await countPasses(now());
    setPasses(left);
    return left;
  };
  useEffect(() => {
    let current = true;
    void count().then((left) => {
      if (!current) return;
      if (left > 0) onChange(wanted);
      else getReporter(identity.pubkey).then(({ data }) => { if (current) setDays(data.days); }, () => {});
    });
    return () => { current = false; };
  }, [identity.pubkey]);

  async function get() {
    setBusy(true);
    setProblem(null);
    try {
      await getPasses(identity, now);
      await count();
      choose(true);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : 'The server did not answer. Try again later.');
    } finally {
      setBusy(false);
    }
  }
  const choose = (next: boolean) => {
    saveSetting(CHOICE, next ? 'yes' : 'no');
    onChange(next);
  };

  if (passes === null) return null;
  if (passes > 0) {
    return (
      <div>
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => choose(e.target.checked)} />
          Report anonymously ({passes} left)
        </label>
        {checked && <p className="muted">Nothing in it says who you are, and it cannot be linked to your other reports. The server can still see your internet address. It earns no points and wins no pledges.</p>}
      </div>
    );
  }
  return (
    <div className="stack">
      {wanted && <p className="warning" role="status">You have no anonymous reports left, so this one would be sent from your account.</p>}
      {days !== null && days < PASS_MIN_DAYS && (
        <p className="muted">After reporting on {PASS_MIN_DAYS} different days, you can report anonymously. You have {days}.</p>
      )}
      {days !== null && days >= PASS_MIN_DAYS && (
        <button type="button" className="button secondary" disabled={busy} onClick={() => void get()}>{busy ? 'Getting passes…' : 'Get anonymous reports'}</button>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
}
