import { countryOf } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { useState } from 'react';
import { nearestStations, type NearbyStation } from '../api/nearest.js';
import { formatDistance } from '../format.js';
import { whereAt } from '../position.js';
import type { Scanned } from '../scan/understand.js';
import { deviceCountry } from '../where.js';
import { findStation } from './findStation.js';
import { ScanPhoto } from './ScanPhoto.js';
import { StationPicker } from './StationPicker.js';
import { useTrail } from './useTrail.js';

interface Props {
  /** `found` says how the app chose the station, if it did: from where a photo was taken, or because the person is there */
  onPick: (station: StationView, scanned: Scanned | null, found: Found) => void;
  /** Whether to choose the station the person is at without asking. False once they said it is another one. */
  auto?: boolean;
  scan?: (photo: Blob) => Promise<Scanned>;
}

/** Choose a station to report on, or take a photo of a sign and let the app find the station. */
export type Found = 'photo' | 'here' | null;

export function ScanSign({ onPick, scan, auto = false }: Props) {
  const { trail, driving } = useTrail();
  const [scanned, setScanned] = useState<Scanned | null>(null);
  const [choices, setChoices] = useState<NearbyStation[] | null>(null);

  async function takeIn(photo: Scanned, snappedAt: number | null): Promise<string> {
    if (photo.kind === 'nothing') return 'No prices found in this photo. Try again closer up, or choose the station and type them.';
    const taken = photo.takenAt !== null ? photo.takenAt * 1000 : snappedAt;
    const at = (photo.kind === 'sign' && photo.at) || (taken !== null ? whereAt(trail.current, taken) : null);
    // Where the photo was taken has done its work here. It goes no further.
    const kept: Scanned = photo.kind === 'sign' ? { ...photo, at: null, words: [] } : photo;
    setScanned(kept);
    setChoices(null);
    const near = at ? await nearestStations(at).then((r) => r.stations, () => []) : [];
    const { sure, choices: options } = findStation(near, photo.kind === 'sign' ? photo.words : []);
    if (sure) {
      onPick(sure.station, kept, 'photo');
      return '';
    }
    if (options.length === 0) return 'Read the prices. The photo does not say where it was taken, so choose the station.';
    setChoices(options);
    return 'Read the prices. Which station are they from?';
  }

  return (
    <>
      {/* Photos are read as American signs show prices. ReportForm drops one that turns out to be of a station elsewhere. */}
      {deviceCountry() === 'US' && <ScanPhoto hint="Passing a station? A photo of its price sign is enough. The app reads the prices and finds the station. Photos are read on this device, and sent only if you choose to." driving={driving} onScanned={takeIn} scan={scan} />}
      {choices ? (
        <>
          <ul className="picker">
            {choices.map(({ station, awayM }) => (
              <li key={station.id}>
                <button type="button" onClick={() => onPick(station, scanned, null)}>
                  <span>{station.name}</span>
                  <span className="muted">{formatDistance(awayM, countryOf(station))} from the photo</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={() => setChoices(null)}>Another station</button>
        </>
      ) : (
        <StationPicker onPick={(station) => onPick(station, scanned, null)} onAtStation={auto && !scanned ? (station) => onPick(station, null, 'here') : undefined} />
      )}
    </>
  );
}
