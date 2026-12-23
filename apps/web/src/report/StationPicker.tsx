import { countryOf } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { nearestStations, type NearbyStation } from '../api/nearest.js';
import { formatDistance } from '../format.js';
import { currentPosition } from '../position.js';
import { reach } from '../where.js';

const COUNT = 10;
/** Nearer than this, the person is at the station: on its forecourt, or passing its sign. */
export const AT_STATION_M = 150;

type State = { step: 'locating' } | { step: 'no-position' } | { step: 'failed' } | { step: 'ready'; stations: NearbyStation[] };

interface Props {
  onPick: (station: StationView) => void;
  /** Given when the person is at a station, which is then chosen without asking */
  onAtStation?: (station: StationView) => void;
}

/** The stations nearest to the device, for choosing which one to report on. */
export function StationPicker({ onPick, onAtStation }: Props) {
  const [state, setState] = useState<State>({ step: 'locating' });

  useEffect(() => {
    let current = true;
    const update = (s: State) => { if (current) setState(s); };
    void (async () => {
      let here;
      try {
        here = await currentPosition(onAtStation !== undefined);
      } catch {
        return update({ step: 'no-position' });
      }
      try {
        const stations = (await nearestStations(here)).stations.slice(0, COUNT);
        const nearest = stations[0];
        if (current && onAtStation && nearest && nearest.awayM <= AT_STATION_M) return onAtStation(nearest.station);
        update({ step: 'ready', stations });
      } catch {
        update({ step: 'failed' });
      }
    })();
    return () => { current = false; };
  }, []);

  if (state.step === 'locating') return <p role="status">Finding stations near you…</p>;
  if (state.step === 'no-position') return <p>Your location is not available. Choose your station on the map instead.</p>;
  if (state.step === 'failed') return <p>The server did not answer, and no stations near here are saved on this device.</p>;
  if (state.stations.length === 0) return <p>No stations within about {reach().around}. Choose one on the map instead.</p>;
  return (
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
  );
}
