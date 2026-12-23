import { COUNTRIES, countryOf, type Country, type Fuel } from '@openfumes/protocol';
import type { ChargerRouteView, ChargerView, LonLat, RouteView as RouteResult, StationView } from '@openfumes/scorer/views';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, getChargerRoute, getRoute, type Cached, type ChargerFilter } from '../api/client.js';
import { findPlaces, type Place } from '../api/geocode.js';
import { ChargerFilters } from '../charge/ChargerFilters.js';
import { hasOf } from '../truckMode.js';
import { ChargerRow } from '../charge/ChargerRow.js';
import { formatAge, formatDistance, formatDuration, formatMiles, unixNow } from '../format.js';
import { rateNote, useRate } from '../exchange.js';
import { currentPosition } from '../position.js';
import { reach } from '../where.js';
import { bestPrice } from '../prices.js';
import { StationRow } from '../ui/StationRow.js';
import { PlaceField, type PlaceValue } from './PlaceField.js';

interface Props {
  fuel: Fuel;
  /** Whether to show only stations that semis can use */
  trucks: boolean;
  /** Set when looking for chargers instead of gas */
  charging: ChargerFilter | null;
  onFilter: (filter: ChargerFilter) => void;
  onSelect: (station: StationView) => void;
  onSelectCharger: (charger: ChargerView) => void;
  onReport: (station: StationView) => void;
  onResult: (route: RouteResult | ChargerRouteView | null) => void;
  /** Shows a place on the map, for a "To" without a "From" */
  onShowPlace: (place: Place) => void;
}

const EMPTY: PlaceValue = { text: '', place: null };

class PlaceNotFound extends Error {}

async function locate({ text, place }: PlaceValue): Promise<Place> {
  if (place) return place;
  const [first] = text.trim() ? await findPlaces(text).catch(() => []) : [];
  if (!first) throw new PlaceNotFound();
  return first;
}

export function RouteView({ fuel, trucks, charging, onFilter, onSelect, onSelectCharger, onReport, onResult, onShowPlace }: Props) {
  const [from, setFrom] = useState(EMPTY);
  const [to, setTo] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Cached<RouteResult | ChargerRouteView> | null>(null);
  const [trip, setTrip] = useState<{ from: LonLat; to: LonLat } | null>(null);
  const latest = useRef(0);
  const [reportedOnly, setReportedOnly] = useState(false);

  // On a phone the answer is below the form.
  const answer = useRef<HTMLParagraphElement>(null);
  // In braces because newer browsers return a promise here, which React would take for a clean-up function and crash.
  useEffect(() => { answer.current?.scrollIntoView?.({ block: 'start' }); }, [result]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    // Only a "To": just go there. A trip needs a start, and "Use my location" gives one.
    if (!from.text.trim() && !from.place) {
      try {
        const place = await locate(to);
        setTo({ text: place.label, place });
        setBusy(false);
        onShowPlace(place);
      } catch (problem) {
        fail(problem);
      }
      return;
    }
    try {
      const [a, b] = await Promise.all([locate(from), locate(to)]);
      // Show which places were found, in case they are not the ones meant.
      setFrom({ text: a.label, place: a });
      setTo({ text: b.label, place: b });
      setTrip({ from: a.at, to: b.at });
    } catch (problem) {
      fail(problem);
    }
  }

  function fail(problem: unknown) {
    setBusy(false);
    setResult(null);
    onResult(null);
    if (problem instanceof PlaceNotFound) setError('Could not find that place.');
    else if (problem instanceof ApiError) setError(problem.message);
    else setError('The server did not answer, and this route is not saved on this device.');
  }

  // Also when the fuel or the plug changes, since the stops along the way are then different ones.
  useEffect(() => {
    if (!trip) return;
    const mine = ++latest.current;
    setBusy(true);
    (charging ? getChargerRoute(trip.from, trip.to, charging) : getRoute(trip.from, trip.to, fuel, hasOf(trucks))).then(
      (found) => {
        if (mine !== latest.current) return;
        setBusy(false);
        setResult(found);
        onResult(found.data);
      },
      (problem: unknown) => { if (mine === latest.current) fail(problem); },
    );
  }, [trip, fuel, trucks, charging]);

  async function useMyLocation() {
    setError(null);
    try {
      setFrom({ text: 'My location', place: { label: 'My location', at: await currentPosition() } });
    } catch {
      setError('Your location is not available. Type a starting place instead.');
    }
  }

  const stations = result && 'stations' in result.data ? result.data.stations : [];
  const chargers = result && 'chargers' in result.data ? result.data : null;
  /** Where the trip starts. Prices across the border are also said in its units. */
  const home = countryOf(stations[0]);
  const pricedIn = new Set(stations.flatMap((s): Country[] => (bestPrice(s, fuel) ? [countryOf(s)] : [])));
  const rate = useRate(pricedIn.size > 1);
  /** Without an exchange rate, each country has its own */
  const severalCheapest = stations.filter((s) => s.cheapest).length > 1;
  const shown = reportedOnly ? stations.filter((s) => bestPrice(s, fuel)) : stations;

  return (
    <div className="stack">
      <form className="stack route-form" onSubmit={submit}>
        <div className="from">
          <PlaceField label="From" value={from} onChange={setFrom} />
          <button type="button" className="link" onClick={useMyLocation}>Use my location</button>
        </div>
        <PlaceField label="To" value={to} onChange={setTo} />
        <button type="submit" className="button" disabled={busy}>{charging ? 'Find chargers' : 'Find gas'}</button>
        <p className="muted">With only a To, the map goes there.</p>
      </form>
      {charging && <ChargerFilters filter={charging} onChange={onFilter} />}

      {error && <p className="error" role="alert">{error}</p>}

      {result && (
        <>
          <p ref={answer} className="trip">
            <strong>{formatDistance(result.data.distanceM, home)}</strong>, about {formatDuration(result.data.durationS)}
          </p>
          {trucks && !charging && <p className="notice">This route is planned for cars. It does not avoid low bridges, weight limits or roads closed to trucks.</p>}
          {result.data.credit && <p className="muted">Route: {result.data.credit}</p>}
          {result.fromCache && <p className="notice">Showing saved prices from {formatAge(result.fetchedAt, unixNow())}.</p>}
          {chargers ? (
            <>
              {chargers.chargers.length === 0 && <p>No chargers like that within {reach().beside} of this route.</p>}
              {chargers.cut && <p className="notice">There are many chargers on this route, so some slower ones are left out.</p>}
              <ol className="rows">
                {chargers.chargers.map((c) => (
                  <ChargerRow key={c.id} charger={c} place={`${formatMiles(c.alongM)} along`} onSelect={onSelectCharger} />
                ))}
              </ol>
            </>
          ) : stations.length === 0 ? (
            <p>{trucks ? 'No truck stops found' : 'No stations'} within {reach().beside} of this route.</p>
          ) : (
            <>
              <label className="check">
                <input type="checkbox" checked={reportedOnly} onChange={(e) => setReportedOnly(e.target.checked)} />
                Only stations with {stations.some((s) => s.official) ? 'prices' : 'reports'}
              </label>
              {rate && <p className="muted">{rateNote(rate)}</p>}
              {shown.length === 0 && <p>No one has reported a price on this route yet.</p>}
              <ol className="rows">
                {shown.map((s) => (
                  <StationRow
                    key={s.id}
                    station={s}
                    fuel={fuel}
                    place={`${formatDistance(s.alongM, countryOf(s))} along`}
                    home={home}
                    rate={rate}
                    badge={s.cheapest ? (severalCheapest ? `Cheapest on route in ${COUNTRIES[countryOf(s)].name}` : 'Cheapest on route') : undefined}
                    onSelect={onSelect}
                    onReport={onReport}
                  />
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </div>
  );
}
