import type { ChargeCost, CostUnit, Speed } from '@openfumes/protocol';
import type { ChargerView } from '@openfumes/scorer/views';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { formatMiles } from '../format.js';
import { currentPosition, distanceM } from '../position.js';
import { AtLimit, useAtLimit } from '../report/AtLimit.js';
import { costLabel, readCost } from './price.js';

/** Further than this, someone may have picked the wrong charger */
const FAR_M = 800;
const UNITS: [CostUnit | 'free', string][] = [['kwh', 'Per kWh'], ['minute', 'Per minute'], ['hour', 'Per hour'], ['free', 'Free']];

export interface ChargeAnswer {
  speed: Speed;
  cost: ChargeCost;
}

interface Props {
  charger: ChargerView;
  /** Queue the report and try to send it. `left` counts what is still waiting. */
  onSubmit: (answer: ChargeAnswer) => Promise<{ left: number }>;
  onClose: () => void;
  /** Asks the server, after a report was sent, whether points and rewards are paused for more places today */
  isAtLimit?: () => Promise<boolean>;
}

export function ChargeReportForm({ charger, onSubmit, onClose, isAtLimit = async () => false }: Props) {
  const speeds = (['fast', 'slow'] as const).filter((speed) => charger.ports.some((p) => p.fast === (speed === 'fast')));
  const [speed, setSpeed] = useState<Speed>(speeds[0] ?? 'slow');
  const [unit, setUnit] = useState<CostUnit | 'free'>('kwh');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const { atLimit, check } = useAtLimit(isAtLimit);
  const [awayM, setAwayM] = useState(0);
  const id = useId();

  useEffect(() => {
    let current = true;
    currentPosition().then(
      (here) => { if (current) setAwayM(distanceM(here, [charger.lon, charger.lat])); },
      () => {}, // without a position there is nothing to compare
    );
    return () => { current = false; };
  }, [charger.lon, charger.lat]);

  const known = charger.reported.find((r) => r.speed === speed && r.freshness !== 'expired');
  const read = readCost(unit, amount, fee);

  async function send(cost: ChargeCost) {
    setBusy(true);
    setProblem(null);
    try {
      const { left } = await onSubmit({ speed, cost });
      if (left === 0) check();
      if (left === 0) setResult('Sent. Thanks for reporting.');
      else setResult(navigator.onLine ? 'Saved. It will send when the server answers.' : 'Saved. It will send when you are back online.');
    } catch {
      setProblem('This browser could not save the report. Check that site storage is allowed.');
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if ('problem' in read) setProblem(read.problem);
    else void send(read.cost);
  }

  if (result) {
    return (
      <div className="stack">
        <p role="status" className="result">{result}</p>
        {atLimit && <AtLimit />}
        <button type="button" className="button" onClick={onClose}>Done</button>
      </div>
    );
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {awayM > FAR_M && <p className="warning" role="status">Is this the right charger? You are {formatMiles(awayM)} away.</p>}
      <p className="muted">Report what you pay without a membership.</p>

      {speeds.length > 1 && (
        <fieldset className="choices">
          <legend>Which chargers?</legend>
          {speeds.map((s) => (
            <label className="check" key={s}>
              <input type="radio" name={`${id}-speed`} checked={speed === s} onChange={() => setSpeed(s)} />
              {s === 'fast' ? 'Fast' : 'Slow'}
            </label>
          ))}
        </fieldset>
      )}

      {known && (
        <button type="button" className="button secondary" disabled={busy} onClick={() => void send(known.cost)}>Still {costLabel(known.cost)}</button>
      )}

      <div className="field">
        <label htmlFor={`${id}-unit`}>How it is priced</label>
        <select id={`${id}-unit`} value={unit} onChange={(e) => { setUnit(UNITS.find(([u]) => u === e.target.value)![0]); setProblem(null); }}>
          {UNITS.map(([u, label]) => <option key={u} value={u}>{label}</option>)}
        </select>
      </div>
      {unit !== 'free' && (
        <>
          <div className="field">
            <label htmlFor={`${id}-amount`}>Price {UNITS.find(([u]) => u === unit)![1].replace('Per', 'per')}</label>
            <input id={`${id}-amount`} value={amount} inputMode="decimal" autoComplete="off" placeholder="0.00" onChange={(e) => { setAmount(e.target.value); setProblem(null); }} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-fee`}>Fee to start, if there is one</label>
            <input id={`${id}-fee`} value={fee} inputMode="decimal" autoComplete="off" onChange={(e) => { setFee(e.target.value); setProblem(null); }} />
          </div>
        </>
      )}
      {unit !== 'free' && amount && 'cost' in read && <p>You are reporting <strong>{costLabel(read.cost)}</strong>.</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      <button type="submit" className="button" disabled={busy}>Report price</button>
    </form>
  );
}
