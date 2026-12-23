import { countryOf } from '@openfumes/protocol';
import type { LonLat, StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { nearestStations } from '../api/nearest.js';
import { formatDistance } from '../format.js';
import { currentPosition } from '../position.js';
import { AT_STATION_M } from './StationPicker.js';

/** OpenStreetMap's page for leaving a note, looking at a place, or at the whole map without one */
export function noteUrl(at: LonLat | null): string {
  return at ? `https://www.openstreetmap.org/note/new#map=19/${at[1].toFixed(5)}/${at[0].toFixed(5)}` : 'https://www.openstreetmap.org/note/new';
}

/** What a note about a missing truck stop should say, for the driver to fill in and paste */
export const TRUCK_NOTE = [
  'Truck stop not on the map. Name on the sign: [name].',
  'Semi trucks can fill up here (diesel lanes for trucks).',
  'Also here, if any: truck parking, showers, CAT scale, DEF at the pump.',
  'Sent from OpenFumes (#OpenFumes).',
].join(' ');

interface Props {
  /** For a truck stop: the note asks what truck drivers need, and the stations nearby open to be answered about */
  trucks?: boolean;
  /** The station turned out to be one the map has */
  onPick: (station: StationView) => void;
  onClose: () => void;
}

type Step = { step: 'locating' } | { step: 'nearby'; at: LonLat; stations: { station: StationView; awayM: number }[] } | { step: 'tell'; at: LonLat | null };

/**
 * A station the map does not have. The stations come from OpenStreetMap, so that is where it is added: the driver leaves a
 * note there, a local mapper checks it, and the nightly update brings it here. First the ones it could be are offered.
 */
export function MissingStation({ trucks = false, onPick, onClose }: Props) {
  const [state, setState] = useState<Step>({ step: 'locating' });
  const [copied, setCopied] = useState<boolean | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const at = await currentPosition(true).catch(() => null);
      // Without an answer from the server, the person still knows best.
      const near = at ? await nearestStations(at).then((r) => r.stations.filter((s) => s.awayM <= AT_STATION_M), () => []) : [];
      if (!current) return;
      setState(at && near.length > 0 ? { step: 'nearby', at, stations: near } : { step: 'tell', at });
    })();
    return () => { current = false; };
  }, []);

  if (state.step === 'locating') return <p role="status">Finding where you are…</p>;
  if (state.step === 'nearby') {
    return (
      <div className="stack">
        <p>{trucks ? 'The map has these right around you. If it is one of them, open it and say whether semis can fill up there.' : 'The map has these right around you. Is it one of them?'}</p>
        <ul className="picker">
          {state.stations.map(({ station, awayM }) => (
            <li key={station.id}>
              <button type="button" onClick={() => onPick(station)}>
                <span>{station.name}</span>
                <span className="muted">{formatDistance(awayM, countryOf(station))}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="button secondary" onClick={() => setState({ step: 'tell', at: state.at })}>No, it is not on the list</button>
      </div>
    );
  }
  if (trucks) {
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(TRUCK_NOTE);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    };
    return (
      <div className="stack">
        <p>
          The stations here come from OpenStreetMap, the free map that anyone can edit. To add a truck stop, leave a note
          there: put the pin on the truck pumps and say what the sign says and what is there for trucks. A local mapper checks
          it and adds it, and it shows up here the day after. You do not need an account.
        </p>
        <p>You can start from this, and change the parts in brackets:</p>
        <blockquote className="muted">{TRUCK_NOTE}</blockquote>
        <button type="button" className="button secondary" onClick={() => void copy()}>Copy this text</button>
        {copied !== null && <p role="status">{copied ? 'Copied. Paste it into the note.' : 'This browser would not copy it. Select the text above and copy it by hand.'}</p>}
        <a className="button" href={noteUrl(state.at)} target="_blank" rel="noopener noreferrer">Leave a note on OpenStreetMap</a>
        <p className="muted">{state.at ? 'The map opens where you are now.' : 'Your location is not available, so find the truck stop on the map there.'}</p>
        <button type="button" className="button secondary" onClick={onClose}>Close</button>
      </div>
    );
  }
  return (
    <div className="stack">
      <p>
        The stations here come from OpenStreetMap, the free map that anyone can edit. To add one, leave a note there: put the
        pin on the station and say what the sign says and which fuels it sells. A local mapper checks it and adds it. That
        can take a while, and once it is done the station shows up here the next day. You do not need an account.
      </p>
      <a className="button" href={noteUrl(state.at)} target="_blank" rel="noopener noreferrer">Leave a note on OpenStreetMap</a>
      <p className="muted">{state.at ? 'The map opens where you are now.' : 'Your location is not available, so find the station on the map there.'}</p>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  );
}
