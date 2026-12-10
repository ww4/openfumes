import { PLUG_NAMES } from '@openfumes/protocol';
import type { ChargerView } from '@openfumes/scorer/views';
import { formatAge } from '../format.js';
import { directionsUrl } from '../position.js';
import { chargePriceLabel, costLabel, powerLabel } from './price.js';

/** Everything known about one charger. */
interface Props {
  charger: ChargerView;
  onReport: () => void;
  onClose: () => void;
  now: () => number;
}

export function ChargerSheet({ charger, onReport, onClose, now }: Props) {
  const { price, ports } = charger;
  const label = price && (chargePriceLabel(price) ?? price.text);
  const reported = charger.reported.filter((r) => r.freshness !== 'expired');
  const bothSpeeds = new Set(ports.map((p) => p.fast)).size > 1;
  return (
    <section className="stack" aria-label={charger.name}>
      <header className="sheet-header">
        <div>
          <h2>{charger.name}</h2>
          {charger.network && <p className="muted">{charger.network}</p>}
          <p className="muted">{charger.address}</p>
        </div>
        <button type="button" className="link" onClick={onClose}>Close</button>
      </header>

      {charger.teslaOnly && <p className="notice">Open to Teslas only.</p>}
      {charger.customersOnly && <p className="notice">For customers of the place it stands at.</p>}

      {reported.map((r) => (
        <div className={`charge-report ${r.freshness}`} key={r.speed}>
          {bothSpeeds && <p>{r.speed === 'fast' ? 'Fast chargers' : 'Slow chargers'}</p>}
          <p className="charge-price large">{costLabel(r.cost)}</p>
          <p className="age">{r.status === 'confirmed' ? 'Confirmed, ' : ''}{formatAge(r.observedAt, now())}</p>
        </div>
      ))}
      {reported.length === 0 && label && <p className="charge-price large">{label}</p>}
      {reported.length === 0 && !label && <p>No price yet. If you are there, you can be the first to report it.</p>}
      {reported.length > 0 && label && <p className="muted">The operator's listed price: {label}</p>}
      <button type="button" className="button" onClick={onReport}>Report price</button>

      <dl className="prices">
        {ports.map((port) => (
          <div className="price-row fresh" key={`${port.plug} ${port.kw} ${port.fast}`}>
            <dt>{PLUG_NAMES[port.plug]}</dt>
            <dd>{powerLabel(port)} × {port.count}</dd>
          </div>
        ))}
      </dl>

      {charger.hours && <p>{charger.hours}</p>}
      <a className="button secondary" href={directionsUrl(charger.lat, charger.lon, charger.name)}>Directions</a>
      <p className="muted">This charger is from the US Department of Energy's public list. Listed prices can be out of date.</p>
    </section>
  );
}
