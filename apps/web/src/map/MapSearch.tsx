import type { LonLat, StationView } from '@openfumes/scorer/views';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { searchStations } from '../api/client.js';
import { findPlaces, type Place } from '../api/geocode.js';

interface Props {
  /** The middle of the map, so that nearer stations come first */
  near: () => LonLat | null;
  onStation: (station: StationView) => void;
  onPlace: (place: Place) => void;
}

/**
 * `38.14, -84.91` or `38.14 -84.91` as a place. Latitude comes first, the way phones and maps share them, unless only the
 * other way round lands in North America, as `-84.91, 38.14` does.
 */
export function readCoordinates(text: string): LonLat | null {
  const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [a, b] = [Number(match[1]), Number(match[2])];
  const latLon: LonLat | null = Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [b, a] : null;
  const lonLat: LonLat | null = Math.abs(b) <= 90 && Math.abs(a) <= 180 ? [a, b] : null;
  // Both can make sense: take the one in North America, where the stations are.
  const here = (p: LonLat | null) => p !== null && p[1] > 10 && p[1] < 75 && p[0] > -170 && p[0] < -50;
  return here(latLon) ? latLon : here(lonLat) ? lonLat : latLon ?? lonLat;
}

type Found = { stations: StationView[]; places: Place[]; failed: boolean };
const NOTHING: Found = { stations: [], places: [], failed: false };

/** One box for a station by name, a town or address, or coordinates. Stations come first, then places. */
export function MapSearch({ near, onStation, onPlace }: Props) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found>(NOTHING);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const query = text.trim();
  const coordinates = readCoordinates(query);

  useEffect(() => {
    setFound(NOTHING);
    if (query.length < 2 || coordinates) return;
    const abort = new AbortController();
    // Wait for a pause in typing: the public place search asks to be used sparingly.
    const timer = setTimeout(() => {
      setBusy(true);
      void Promise.allSettled([
        searchStations(query, near()).then((r) => r.data),
        query.length >= 3 ? findPlaces(query, abort.signal) : Promise.resolve([]),
      ]).then(([stations, places]) => {
        if (abort.signal.aborted) return;
        setBusy(false);
        setFound({
          stations: stations.status === 'fulfilled' ? stations.value : [],
          places: places.status === 'fulfilled' ? places.value : [],
          failed: stations.status === 'rejected' && places.status === 'rejected',
        });
      });
    }, 400);
    return () => {
      clearTimeout(timer);
      abort.abort();
      setBusy(false);
    };
  }, [query, coordinates === null]);

  function done() {
    setText('');
    setFound(NOTHING);
    input.current?.blur();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (coordinates) {
      onPlace({ label: query, at: coordinates });
      return done();
    }
    const [station] = found.stations;
    const [place] = found.places;
    // The same address in more than one town: the person picks from the list.
    if (found.stations.filter((s) => s.addressMatch).length > 1) return;
    if (station) { onStation(station); done(); } else if (place) { onPlace(place); done(); }
  }

  const open = focused && query.length >= 2;
  const nothing = !busy && !coordinates && found.stations.length === 0 && found.places.length === 0;
  return (
    <form className="map-search" role="search" onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">Search for a station or place</label>
      <input
        ref={input}
        id={id}
        type="search"
        value={text}
        placeholder="Station, town, address"
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {open && (
        <div className="suggestions map-search-results">
          {coordinates && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPlace({ label: query, at: coordinates }); done(); }}>
              Go to {coordinates[1].toFixed(5)}, {coordinates[0].toFixed(5)}
            </button>
          )}
          {found.stations.length > 0 && <p className="suggestions-head">Stations</p>}
          {found.stations.map((s) => (
            <button type="button" key={s.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { onStation(s); done(); }}>
              <span>{s.name}</span>
              {s.addressMatch ? <small>At the address you typed{s.address ? `: ${s.address}` : ''}</small>
                : s.nameSource === 'list' && s.nameFrom ? <small>{s.address ? `${s.address} · ` : ''}name from {s.nameFrom}'s store list</small>
                : (s.address || (s.brand && s.brand !== s.name)) && <small>{s.address ?? s.brand}</small>}
            </button>
          ))}
          {found.places.length > 0 && <p className="suggestions-head">Places</p>}
          {found.places.map((p) => (
            <button type="button" key={p.at.join()} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPlace(p); done(); }}>
              {p.label}
            </button>
          ))}
          {busy && <p className="suggestions-note" role="status">Searching…</p>}
          {nothing && query.length >= 3 && (
            <p className="suggestions-note" role="status">
              {found.failed ? 'The search did not answer. Try again in a moment.' : 'Nothing found. A station near here? Try its brand, or the town.'}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
