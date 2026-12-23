import type { StationView } from '@openfumes/scorer/views';
import { useId, useState, type FormEvent } from 'react';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { addStations, loadTerms, MAX_STATIONS, newList, useLists } from './lists.js';
import { pickWarning } from './onlinePrices.js';
import { updateList } from './reward.js';

interface Props {
  station: StationView;
  identity: Identity | null;
  onClose: () => void;
}

/** Put a station on watch lists, or take it off them. */
export function WatchPicker({ station, identity, onClose }: Props) {
  const id = useId();
  const lists = useLists();
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const watched = { id: station.id, name: station.name, lat: station.lat, lon: station.lon };

  const warning = lists.some((l) => l.reward.on) ? pickWarning(station) : null;

  async function toggle(listId: string, on: boolean) {
    setFailure(null);
    try {
      await updateList(identity, listId, (l) => (on ? addStations(l, [watched]).list : { ...l, stations: l.stations.filter((s) => s.id !== station.id) }), loadTerms(), unixNow);
    } catch {
      setFailure('Saved on this device, but the server did not take the change to the reward. It is sent again with your next change.');
    }
  }

  function create(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    newList(trimmed, [watched]);
    setName('');
  }

  return (
    <div className="stack">
      <p className="muted">Watch lists keep stations you care about together, so you can see their prices at a glance. They are kept on this device.</p>
      {lists.length > 0 && (
        <fieldset className="checks">
          <legend>Lists</legend>
          {lists.map((l) => {
            const on = l.stations.some((s) => s.id === station.id);
            const full = !on && l.stations.length >= MAX_STATIONS;
            return (
              <label key={l.id}>
                <input type="checkbox" checked={on} disabled={full} onChange={(e) => void toggle(l.id, e.target.checked)} />
                {' '}{l.name}
                <span className="muted"> ({l.stations.length === 1 ? '1 station' : `${l.stations.length} stations`}{l.reward.on ? ', reward on' : ''}{full ? ', full' : ''})</span>
              </label>
            );
          })}
        </fieldset>
      )}
      {warning && <p className="notice">{warning}</p>}
      <form className="inline-form" onSubmit={create}>
        <div className="field">
          <label htmlFor={`${id}-name`}>{lists.length === 0 ? 'Name your first list' : 'Or start a new list'}</label>
          <input id={`${id}-name`} value={name} maxLength={60} placeholder="Such as Commute or Trip to Lexington" onChange={(e) => setName(e.target.value)} />
        </div>
        <button type="submit" className="button secondary" disabled={!name.trim()}>Add to new list</button>
      </form>
      {failure && <p className="error" role="alert">{failure}</p>}
      <button type="button" className="button" onClick={onClose}>Done</button>
    </div>
  );
}
