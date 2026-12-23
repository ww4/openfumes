import { countryOf, type ExchangeRate } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import type { ReactNode } from 'react';
import { convertedPrice, rateNote } from '../exchange.js';
import { EXTRA_FUELS, formatAge, FUEL_NAMES } from '../format.js';
import { PotDetails } from '../pledge/PotDetails.js';
import { facilityOf, fuelOrder, isSold } from '../truckMode.js';
import { directionsUrl } from '../position.js';
import { officialTime, shownPrices } from '../prices.js';
import { Address } from '../ui/Address.js';
import { OfficialCredit } from '../ui/OfficialCredit.js';
import { PricePageLink, pricePageFor } from './PricePageLink.js';
import { StationFacts } from './StationFacts.js';
import { NoPrice, Price } from '../ui/Price.js';

interface Props {
  station: StationView;
  trucks?: boolean;
  /** Given near the border, to also say about what a price is in the other country's units */
  rate?: ExchangeRate | null;
  onReport: () => void;
  onPledge: () => void;
  /** Adds the station to a watch list, or takes it off one */
  onWatch?: (() => void) | undefined;
  /** Whether it is on one of this person's watch lists */
  watched?: boolean;
  /** Asks for the station's name, when there is something to ask */
  children?: ReactNode;
  /** A question for drivers about the station, shown above what it has */
  question?: ReactNode;
  /** For correcting what the station has, or with `confirm`, confirming a truck stop from a chain's list */
  facts?: ((done: (note: string | null) => void, confirm: boolean) => ReactNode) | undefined;
  /** The person is about to open the chain's page with prices, beside the app */
  onLeave?: (() => void) | undefined;
  onClose: () => void;
  now: () => number;
}

export function StationSheet({ station, trucks = false, rate = null, onReport, onPledge, onWatch, watched = false, onLeave, onClose, now, children, question, facts }: Props) {
  const prices = shownPrices(station).filter((p) => p.freshness !== 'expired');
  const pricePage = pricePageFor(station);
  const country = countryOf(station);
  return (
    <section className="stack" aria-label={station.name}>
      <header className="sheet-header">
        <div>
          <h2>{station.name}</h2>
          {station.nameSource === 'driver' && <p className="muted">Name not confirmed yet</p>}
          {station.nameSource === 'list' && station.nameFrom && <p className="muted">Name from {station.nameFrom}'s store list</p>}
          {station.unconfirmed && <p className="unconfirmed-label">Unconfirmed truck stop</p>}
          {station.brand && station.brand !== station.name && <p className="muted">{station.brand}</p>}
          <Address station={station} />
        </div>
        <button type="button" className="link" onClick={onClose}>Close</button>
      </header>

      {station.pumps.map((p) => (
        <p key={`${p.fuel} ${p.payment}`} className="warning">
          Check the pump. It showed <Price mills={p.pumpMills} country={country} /> for {FUEL_NAMES[p.fuel]} but charged <Price mills={p.paidMills} country={country} />, {p.people === 1 ? 'one driver says' : `${p.people} drivers say`} ({formatAge(p.observedAt, now())}).
        </p>
      ))}
      <PotDetails station={station} />
      {prices.length === 0 && <p>No reports yet</p>}
      {pricePage && <PricePageLink page={pricePage} onLeave={onLeave} />}
      <dl className="prices">
        {fuelOrder(trucks).flatMap((fuel) => {
          const reported = prices.filter((p) => p.fuel === fuel);
          if (reported.length === 0) {
            // The usual fuels unless marked as not sold here, the others only where they are known to be.
            if (!isSold(station, fuel)) return [];
            return (
              <div key={fuel} className="price-row none">
                <dt>{FUEL_NAMES[fuel]}</dt>
                <dd><NoPrice /></dd>
              </div>
            );
          }
          return reported.map((p) => (
            <div key={`${fuel} ${p.payment}`} className={`price-row ${p.freshness}`}>
              <dt>{FUEL_NAMES[fuel]}{p.payment === 'cash' && ', cash'}</dt>
              <dd>
                <Price mills={p.mills} country={country} />
                {rate && <span className="age converted">{convertedPrice(p.mills, country, country === 'CA' ? 'US' : 'CA', rate)}</span>}
                <span className="age">
                  {p.official ? `${p.official.source}, ${officialTime(p.official.date, now())}` : <>{p.status === 'confirmed' ? 'Confirmed, ' : p.evidence === 'receipt' ? 'From a receipt, ' : p.evidence === 'sign' ? 'From the sign, ' : ''}{p.anonymous && p.status !== 'confirmed' && (p.evidence === 'receipt' || p.evidence === 'sign' ? 'anonymous driver, ' : 'Anonymous driver, ')}{formatAge(p.observedAt, now())}</>}
                </span>
              </dd>
            </div>
          ));
        })}
      </dl>
      {prices.some((p) => p.official) && <p className="muted"><OfficialCredit /></p>}
      {rate && prices.length > 0 && <p className="muted">{rateNote(rate)}</p>}

      <button type="button" className="button" onClick={onReport}>Report prices</button>
      <div className="actions">
        <button type="button" className="button secondary" onClick={onPledge}>Pledge sats</button>
        {onWatch && <button type="button" className="button secondary" aria-pressed={watched} onClick={onWatch}>{watched ? 'Watching' : 'Watch'}</button>}
        <a className="button secondary" href={directionsUrl(station.lat, station.lon, station.name)}>Directions</a>
      </div>
      {question}
      <StationFacts station={station} trucks={trucks} editor={facts} linked={pricePage?.url} />
      {children}
    </section>
  );
}
