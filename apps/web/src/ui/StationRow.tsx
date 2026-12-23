import { countryOf, type Country, type ExchangeRate, type Fuel } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { convertedPrice } from '../exchange.js';
import { formatAge, unixNow } from '../format.js';
import { bestPrice, officialTime } from '../prices.js';
import { Price } from './Price.js';
import { Reward } from './Reward.js';

interface Props {
  station: StationView;
  fuel: Fuel;
  /** Where it is, such as "5 mi north" */
  place: string;
  badge?: string | undefined;
  /** With a `rate`, a price in another country than this one is also said in this one's units */
  home?: Country;
  rate?: ExchangeRate | null;
  onSelect: (station: StationView) => void;
  onReport: (station: StationView) => void;
}

/** One station in a list: its price, or a way to report one. */
export function StationRow({ station, fuel, place, badge, home, rate, onSelect, onReport }: Props) {
  const price = bestPrice(station, fuel);
  const country = countryOf(station);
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
          <Price mills={price.mills} country={country} />
          {rate && home && home !== country && <span className="row-detail">{convertedPrice(price.mills, country, home, rate)}</span>}
          <span className="row-detail">{price.official ? `Official, ${officialTime(price.official.date, unixNow())}` : formatAge(price.observedAt, unixNow())}{price.payment === 'cash' && ', cash'}</span>
        </button>
      ) : (
        <button type="button" className="link row-price" onClick={() => onReport(station)}>Report price</button>
      )}
    </li>
  );
}
