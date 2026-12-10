import type { StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { nearestStations, type NearbyStation } from '../api/nearest.js';
import { formatMiles } from '../format.js';
import { currentPosition } from '../position.js';

const COUNT = 10;

type State = { step: 'locating' } | { step: 'no-position' } | { step: 'failed' } | { step: 'ready'; stations: NearbyStation[] };

/** The stations nearest to the device, for choosing which one to report on. */
export function StationPicker({ onPick }: { onPick: (station: StationView) => void }) {
  const [state, setState] = useState<State>({ step: 'locating' });

  useEffect(() => {
    let current = true;
    const update = (s: State) => { if (current) setState(s); };
    void (async () => {
      let here;
      try {
        here = await currentPosition();
      } catch {
        return update({ step: 'no-position' });
      }
      try {
        update({ step: 'ready', stations: (await nearestStations(here)).stations.slice(0, COUNT) });
      } catch {
        update({ step: 'failed' });
      }
    })();
    return () => { current = false; };
  }, []);

  if (state.step === 'locating') return <p role="status">Finding stations near you…</p>;
  if (state.step === 'no-position') return <p>Your location is not available. Choose your station on the map instead.</p>;
  if (state.step === 'failed') return <p>The server did not answer, and no stations near here are saved on this device.</p>;
  if (state.stations.length === 0) return <p>No stations within about 25 miles. Choose one on the map instead.</p>;
  return (
    <ul className="picker">
      {state.stations.map(({ station, awayM }) => (
        <li key={station.id}>
          <button type="button" onClick={() => onPick(station)}>
            <span>{station.name}</span>
            <span className="muted">{formatMiles(awayM)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
