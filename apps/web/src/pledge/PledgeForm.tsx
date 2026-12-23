import { FUELS, type Fuel, type PledgeFacility } from '@openfumes/protocol';
import { PLEDGE_MAX_SATS, PLEDGE_MIN_SATS } from '@openfumes/scoring';
import { useId, useState, type FormEvent } from 'react';
import { formatSats, FUEL_NAMES } from '../format.js';
import { PricePageLink, type PricePage } from '../map/PricePageLink.js';
import { NotPublished } from '../outbox/publish.js';

const DAYS = [1, 3, 7, 14, 30];

interface Props {
  fuel: Fuel;
  /** Start with the pledge for whoever settles whether semis can fill up, rather than for a price */
  forTrucks?: boolean;
  /** Where the station's own prices are posted online, so that nobody pays for what they can look up */
  pricePage?: PricePage | undefined;
  /** The person is about to open that page, beside the app */
  onLeave?: (() => void) | undefined;
  onSubmit: (pledge: { fuel: Fuel | null; facility: PledgeFacility | null; sats: number; days: number }) => Promise<void>;
  onClose: () => void;
}

type For = Fuel | 'any' | 'trucks';

export function PledgeForm({ fuel: selectedFuel, forTrucks = false, pricePage, onLeave, onSubmit, onClose }: Props) {
  const [amount, setAmount] = useState('');
  const [fuel, setFuel] = useState<For>(forTrucks ? 'trucks' : selectedFuel);
  const [days, setDays] = useState(7);
  const [error, setError] = useState<string | null>(null);
  /** Why the pledge did not go through. Shown by the button, since on a phone the field above is off the screen. */
  const [failure, setFailure] = useState<string | null>(null);
  const [step, setStep] = useState<'form' | 'busy' | 'done'>('form');
  const id = useId();
  // No website says whether semis can fill up.
  const online = fuel === 'trucks' ? undefined : pricePage;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const sats = Number(amount);
    if (!Number.isInteger(sats) || sats < PLEDGE_MIN_SATS) return setError(`Pledge at least ${formatSats(PLEDGE_MIN_SATS)}.`);
    if (sats > PLEDGE_MAX_SATS) return setError(`Pledge at most ${formatSats(PLEDGE_MAX_SATS)}.`);
    setError(null);
    setFailure(null);
    setStep('busy');
    try {
      await onSubmit({ fuel: fuel === 'any' || fuel === 'trucks' ? null : fuel, facility: fuel === 'trucks' ? 'trucks' : null, sats, days });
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
        <p role="status" className="result">
          {fuel === 'trucks'
            ? 'Pledged. You will be asked to pay when a second driver agrees with the first on whether semis can fill up here.'
            : 'Pledged. You will be asked to pay when someone reports the price.'}
        </p>
        <button type="button" className="button" onClick={onClose}>Done</button>
      </div>
    );
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {online && (
        <div className="notice stack">
          <p><strong>This station's prices may already be online</strong></p>
          <p>{online.chain} posts them on its website, so you can check for free. If you pledge, someone may just copy the price from there.</p>
          <PricePageLink page={online} introduced onLeave={onLeave} />
        </div>
      )}
      <p className="muted">
        {fuel === 'trucks'
          ? 'Promise sats to the driver who settles whether semi trucks can fill up here: the second one to agree, yes or no. You pay them from your own wallet afterwards.'
          : 'Promise sats to the first person who reports a price here. You pay them from your own wallet afterwards.'}
      </p>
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
        <label htmlFor={`${id}-fuel`}>For</label>
        <select id={`${id}-fuel`} value={fuel} onChange={(e) => setFuel(e.target.value as For)}>
          <optgroup label="A price">
            <option value="any">Any fuel</option>
            {FUELS.map((f) => <option key={f} value={f}>{FUEL_NAMES[f]}</option>)}
          </optgroup>
          <optgroup label="An answer">
            <option value="trucks">Whether semis can fill up here</option>
          </optgroup>
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-days`}>Open for</label>
        <select id={`${id}-days`} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {DAYS.map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
        </select>
      </div>
      {(error ?? failure) && <p className="error" role="alert" id={`${id}-error`}>{error ?? failure}</p>}
      <button type="submit" className="button" disabled={step === 'busy'}>{step === 'busy' ? 'Pledging…' : online ? 'Pledge anyway' : 'Pledge'}</button>
    </form>
  );
}
