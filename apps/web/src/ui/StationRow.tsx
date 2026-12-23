import { countryOf, type Fuel } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { formatAge, unixNow } from '../format.js';
import { bestPrice } from '../prices.js';
import { Price } from './Price.js';
import { Reward } from './Reward.js';

interface Props {
  station: StationView;
  fuel: Fuel;
  /** Where it is, such as "5 mi north" */
  place: string;
  badge?: string | undefined;
  onSelect: (station: StationView) => void;
  onReport: (station: StationView) => void;
}

/** One station in a list: its price, or a way to report one. */
export function StationRow({ station, fuel, place, badge, onSelect, onReport }: Props) {
  const price = bestPrice(station, fuel);
  return (
    <li className={`row ${price?.freshness ?? 'none'}`}>
      <button type="button" className="row-main" onClick={() => onSelect(station)}>
        <span className="row-name">{station.name}</span>
        <span className="row-detail">{place}</span>
        {station.verifiedSats > 0 ? (
          <Reward sats={station.verifiedSats} verified />
        ) : (
          station.potSats > 0 ? <Reward sats={station.potSats} verified={false} /> : (station.autoSats ?? 0) > 0 && <Reward sats={station.autoSats!} verified={false} auto />
        )}
        {badge && <span className="badge-sign">{badge}</span>}
      </button>
      {price ? (
        <button type="button" className="row-price" onClick={() => onSelect(station)}>
          <Price mills={price.mills} country={countryOf(station)} />
          <span className="row-detail">{formatAge(price.observedAt, unixNow())}{price.payment === 'cash' && ', cash'}</span>
        </button>
      ) : (
        <button type="button" className="link row-price" onClick={() => onReport(station)}>Report price</button>
      )}
    </li>
  );
}
