import type { ChargerView } from '@openfumes/scorer/views';
import { formatAge, unixNow } from '../format.js';
import { bestCost, chargePriceLabel, costLabel, powerLabel, strongest } from './price.js';

/** One charger in a list: where it is, how fast it is and what it costs. */
export function ChargerRow({ charger, place, onSelect }: { charger: ChargerView; place: string; onSelect: (charger: ChargerView) => void }) {
  const driver = bestCost(charger);
  const price = driver ? costLabel(driver.cost) : charger.price && chargePriceLabel(charger.price);
  const limits = [charger.teslaOnly && 'Teslas only', charger.customersOnly && 'Customers only'].filter(Boolean);
  return (
    <li className={`row ${driver?.freshness ?? (price ? 'fresh' : 'none')}`}>
      <button type="button" className="row-main" onClick={() => onSelect(charger)}>
        <span className="row-name">{charger.name}</span>
        <span className="row-detail">{[charger.network, powerLabel(strongest(charger))].filter(Boolean).join(', ')}</span>
        <span className="row-detail">{place}</span>
        {limits.length > 0 && <span className="row-detail">{limits.join(', ')}</span>}
      </button>
      <button type="button" className="row-price" onClick={() => onSelect(charger)}>
        {price ? <span className="charge-price">{price}</span> : <span className="row-detail">{charger.price ? 'See price' : 'No price yet'}</span>}
        {driver && <span className="row-detail">{formatAge(driver.observedAt, unixNow())}</span>}
      </button>
    </li>
  );
}
