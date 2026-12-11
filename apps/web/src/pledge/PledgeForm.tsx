import { FUELS, type Fuel } from '@openfumes/protocol';
import { PLEDGE_MAX_SATS, PLEDGE_MIN_SATS } from '@openfumes/scoring';
import { useId, useState, type FormEvent } from 'react';
import { formatSats, FUEL_NAMES } from '../format.js';
import { NotPublished } from '../outbox/publish.js';

const DAYS = [1, 3, 7, 14, 30];

interface Props {
  fuel: Fuel;
  onSubmit: (pledge: { fuel: Fuel | null; sats: number; days: number }) => Promise<void>;
  onClose: () => void;
}

export function PledgeForm({ fuel: selectedFuel, onSubmit, onClose }: Props) {
  const [amount, setAmount] = useState('');
  const [fuel, setFuel] = useState<Fuel | 'any'>(selectedFuel);
  const [days, setDays] = useState(7);
  const [error, setError] = useState<string | null>(null);
  /** Why the pledge did not go through. Shown by the button, since on a phone the field above is off the screen. */
  const [failure, setFailure] = useState<string | null>(null);
  const [step, setStep] = useState<'form' | 'busy' | 'done'>('form');
  const id = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const sats = Number(amount);
    if (!Number.isInteger(sats) || sats < PLEDGE_MIN_SATS) return setError(`Pledge at least ${formatSats(PLEDGE_MIN_SATS)}.`);
    if (sats > PLEDGE_MAX_SATS) return setError(`Pledge at most ${formatSats(PLEDGE_MAX_SATS)}.`);
    setError(null);
    setFailure(null);
    setStep('busy');
    try {
      await onSubmit({ fuel: fuel === 'any' ? null : fuel, sats, days });
      setStep('done');
    } catch (problem) {
      setStep('form');
      if (problem instanceof NotPublished && problem.refusal) setFailure(`The server refused the pledge: ${problem.refusal}.`);
      else if (problem instanceof NotPublished) setFailure('The server did not answer. Look at your open pledges, under Payment in the You tab, before you try again, in case it arrived.');
      else setFailure('The pledge could not be signed, so nothing was pledged. If you use a Nostr extension, check that it is unlocked and on the right account.');
    }
  }

  if (step === 'done') {
    return (
      <div className="stack">
        <p role="status" className="result">Pledged. You will be asked to pay when someone reports the price.</p>
        <button type="button" className="button" onClick={onClose}>Done</button>
      </div>
    );
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <p className="muted">Promise sats to the first person who reports a price here. You pay them from your own wallet afterwards.</p>
      <div className="field">
        <label htmlFor={`${id}-sats`}>Sats</label>
        <input
          id={`${id}-sats`}
          inputMode="numeric"
          autoComplete="off"
          value={amount}
          onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '')); setError(null); }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-fuel`}>For a price of</label>
        <select id={`${id}-fuel`} value={fuel} onChange={(e) => setFuel(e.target.value as Fuel | 'any')}>
          <option value="any">Any fuel</option>
          {FUELS.map((f) => <option key={f} value={f}>{FUEL_NAMES[f]}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-days`}>Open for</label>
        <select id={`${id}-days`} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {DAYS.map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
        </select>
      </div>
      {(error ?? failure) && <p className="error" role="alert" id={`${id}-error`}>{error ?? failure}</p>}
      <button type="submit" className="button" disabled={step === 'busy'}>{step === 'busy' ? 'Pledging…' : 'Pledge'}</button>
    </form>
  );
}
