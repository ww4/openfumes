import { convertMills, COUNTRIES, countryOf, type Country, type ExchangeRate, type Fuel } from '@openfumes/protocol';
import type { LonLat, StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { nearestStations, type NearbyStation } from '../api/nearest.js';
import { formatAge, formatDistance, FUEL_NAMES, unixNow } from '../format.js';
import { rateNote, useRate } from '../exchange.js';
import { direction } from '../position.js';
import { bestPrice } from '../prices.js';
import { loadSetting, saveSetting } from '../settings.js';
import { StationRow } from '../ui/StationRow.js';
import { hasOf } from '../truckMode.js';
import { reach } from '../where.js';

const MAX_ROWS = 50;
type Sort = 'distance' | 'price';

interface Props {
  /** The point to measure from */
  here: LonLat;
  /** Whether that is the device's position, rather than the middle of the map */
  isDevice: boolean;
  fuel: Fuel;
  /** Whether to list only stations that semis can use */
  trucks: boolean;
  /** Turns truck mode on */
  onTrucks: () => void;
  /** Changes when prices may have */
  version: number;
  onSelect: (station: StationView) => void;
  onReport: (station: StationView) => void;
}

/** Stations around a point, nearest or cheapest first. */
export function NearbyList({ here, isDevice, fuel, trucks, onTrucks, version, onSelect, onReport }: Props) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof nearestStations>> | 'failed' | null>(null);
  const [sort, setSort] = useState<Sort>(() => (loadSetting('sort') === 'price' ? 'price' : 'distance'));
  const [lon, lat] = here;

  useEffect(() => {
    let current = true;
    nearestStations([lon, lat], hasOf(trucks)).then(
      (result) => { if (current) setFound(result); },
      () => { if (current) setFound('failed'); },
    );
    return () => { current = false; };
  }, [lon, lat, trucks, version]);

  const stations = found === null || found === 'failed' ? [] : found.stations;
  const pricedIn = new Set(stations.flatMap(({ station }): Country[] => (bestPrice(station, fuel) ? [countryOf(station)] : [])));
  const rate = useRate(pricedIn.size > 1);

  if (found === null) return <p role="status">Finding stations…</p>;
  if (found === 'failed') return <p>The server did not answer, and no stations here are saved on this device.</p>;
  const rows = sortStations(stations, sort, fuel, rate).slice(0, MAX_ROWS);
  const home = countryOf(stations[0]?.station);
  return (
    <section className="stack" aria-label="Nearby stations">
      <header className="sheet-header">
        <h2>{FUEL_NAMES[fuel]} {isDevice ? 'near you' : 'in this area'}</h2>
        <label className="sort">
          <span className="visually-hidden">Sort by</span>
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              saveSetting('sort', e.target.value);
            }}
          >
            <option value="distance">Nearest first</option>
            <option value="price">Cheapest first</option>
          </select>
        </label>
      </header>
      {!trucks && (fuel === 'diesel' || fuel === 'def') && (
        <button type="button" className="truck-link" onClick={onTrucks}>Show truck stops only</button>
      )}
      {found.fromCache && <p className="notice">Showing saved prices from {formatAge(found.fetchedAt, unixNow())}.</p>}
      {pricedIn.size > 1 && (rate ? <p className="muted">{rateNote(rate)}</p> : sort === 'price' && (
        <p className="muted">There is no recent exchange rate, so prices in {COUNTRIES[home].name} come first, and then those across the border.</p>
      ))}
      {rows.length === 0 && <p>{trucks ? 'No truck stops found' : 'No stations'} within about {reach().around}.</p>}
      <ol className="rows">
        {rows.map(({ station, awayM }) => (
          <StationRow
            key={station.id}
            station={station}
            fuel={fuel}
            place={`${formatDistance(awayM, countryOf(station))} ${direction(here, [station.lon, station.lat])}`}
            home={home}
            rate={rate}
            onSelect={onSelect}
            onReport={onReport}
          />
        ))}
      </ol>
    </section>
  );
}

/**
 * By distance as given. By price, stations without one go last, still by distance. Across the border, prices are compared by
 * the exchange rate. Without one, those in the nearest station's country come first, and then those in the other.
 */
function sortStations(stations: NearbyStation[], sort: Sort, fuel: Fuel, rate: ExchangeRate | null): NearbyStation[] {
  if (sort === 'distance') return stations;
  const home = countryOf(stations[0]?.station);
  const mills = ({ station }: NearbyStation) => {
    const price = bestPrice(station, fuel)?.mills ?? Infinity;
    return rate ? convertMills(price, countryOf(station), home, rate) : price;
  };
  const abroad = (s: NearbyStation) => Number(!rate && mills(s) !== Infinity && countryOf(s.station) !== home);
  const unpriced = (s: NearbyStation) => Number(mills(s) === Infinity);
  return [...stations].sort((a, b) => {
    const [x, y] = [mills(a), mills(b)];
    return unpriced(a) - unpriced(b) || abroad(a) - abroad(b) || (x === y ? a.awayM - b.awayM : x - y);
  });
}
