import type { Facilities, Facility } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { useState, type FormEvent } from 'react';
import { answerOf, changedAnswers, FACILITY_LOOKS, FacilityIcon, ListName, nextAnswer, sectionsFor, type Answer } from '../map/facilities.js';
import { OsmConsent } from './OsmConsent.js';

interface Props {
  station: StationView;
  /** Every key of this person, to tell their own word from someone else's */
  mine: ReadonlySet<string>;
  /** Puts what trucks need first */
  trucks: boolean;
  /** Queue the answers and try to send them. `left` counts what is still waiting. */
  onSend: (facilities: Facilities) => Promise<{ left: number }>;
  /** Closes the editor, saying how it went when something was sent */
  onDone: (note: string | null) => void;
  /** Opened to confirm a truck stop from a chain's list: semi trucks start as marked here, ready to send */
  confirmTrucks?: boolean;
}

const SAYS: Record<Answer, string> = { yes: 'here', no: 'not here', unknown: 'not sure' };

/** A grid of what a station can have. Tapping a tile says whether it is here. */
export function FacilitiesForm({ station, mine, trucks, onSend, onDone, confirmTrucks = false }: Props) {
  const { facilitySuggestions = [], trucksFrom, chain } = station;
  // What a chain's list says is there to be confirmed, so it starts as not known from drivers or the map.
  const known = trucksFrom === 'chain' ? withoutTrucks(station.facilities ?? {}) : (station.facilities ?? {});
  const [draft, setDraft] = useState<Partial<Record<Facility, Answer>>>(confirmTrucks ? { trucks: 'yes' } : {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = (facility: Facility) => draft[facility] ?? answerOf(known, facility);
  const changes = changedAnswers(known, draft);
  const count = Object.keys(changes).length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (count === 0) return setError('Tap what you have seen here first.');
    setBusy(true);
    setError(null);
    try {
      const { left } = await onSend(changes);
      onDone(left > 0 ? 'Saved. It will send when you are back online.' : 'Sent. Thanks. A change counts once two drivers agree.');
    } catch {
      setError('This browser could not save your answers. Check that site storage is allowed.');
      setBusy(false);
    }
  }

  return (
    <form className="stack facts-editor" onSubmit={submit} aria-label="What is at this station">
      <p className="muted">Tap once if it's here, twice if it isn't, a third time if you're not sure.</p>
      {sectionsFor(trucks).map(({ name, facilities }) => (
        <fieldset key={name}>
          <legend>{name}</legend>
          <div className="tiles">
            {facilities.map((facility) => {
              const now = answer(facility);
              const { short } = FACILITY_LOOKS[facility];
              const other = facilitySuggestions.find((s) => s.facility === facility && !mine.has(s.by) && known[facility] === undefined);
              return (
                <button
                  type="button"
                  key={facility}
                  className={`tile ${now}${changes[facility] !== undefined ? ' changed' : ''}`}
                  aria-label={`${short}: ${SAYS[now]}`}
                  onClick={() => { setError(null); setDraft((d) => ({ ...d, [facility]: nextAnswer(d[facility] ?? answerOf(known, facility)) })); }}
                >
                  <span className="tile-mark" aria-hidden="true">{now === 'yes' ? '✓' : now === 'no' ? '✕' : ''}</span>
                  <FacilityIcon facility={facility} />
                  <span className="tile-label">{short}</span>
                  {other && now === 'unknown' && <small>A driver says {other.has ? 'yes' : 'no'}</small>}
                  {!other && facility === 'trucks' && trucksFrom === 'chain' && chain && now === 'unknown' && <small>{ListName(chain.name)} says yes</small>}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="muted">Everyone can see your answers. <OsmConsent what="them" /></p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>{count > 1 ? `Send ${count} changes` : 'Send'}</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => onDone(null)}>Cancel</button>
      </div>
    </form>
  );
}

function withoutTrucks({ trucks: _, ...rest }: Facilities): Facilities {
  return rest;
}
