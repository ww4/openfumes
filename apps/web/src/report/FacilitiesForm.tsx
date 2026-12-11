import { FACILITIES, type Facilities, type Facility } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { useId, useState, type FormEvent } from 'react';
import { FACILITY_LOOKS, FacilityIcon } from '../map/facilities.js';

interface Props {
  station: StationView;
  /** Every key of this person, to tell their own word from someone else's. Null until known. */
  mine: ReadonlySet<string> | null;
  /** Queue the answers and try to send them. `left` counts what is still waiting. */
  onSend: (facilities: Facilities) => Promise<{ left: number }>;
}

/** Lets a driver say what a station has, and confirm or correct what others said. */
export function FacilitiesForm({ station, mine, onSend }: Props) {
  const { facilities: known = {}, facilitySuggestions = [] } = station;
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Facilities>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  if (mine === null) return null;

  const said = (facility: Facility) => facilitySuggestions.find((s) => s.facility === facility && !mine.has(s.by));
  const own = (facility: Facility) => facilitySuggestions.find((s) => s.facility === facility && mine.has(s.by));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Object.keys(answers).length === 0) return setError('Choose Yes or No for at least one.');
    setBusy(true);
    setError(null);
    try {
      const { left } = await onSend(answers);
      setNote(left > 0 ? 'Saved. It will send when you are back online.' : 'Sent. Thanks. An answer counts once two drivers agree.');
      setOpen(false);
      setAnswers({});
    } catch {
      setError('This browser could not save your answers. Check that site storage is allowed.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <>
        {note && <p role="status">{note}</p>}
        <button type="button" className="link" onClick={() => { setOpen(true); setNote(null); }}>Add or correct what is here</button>
      </>
    );
  }
  return (
    <form className="stack claim" onSubmit={submit} aria-label="What is at this station">
      <p>Answer only what you have seen here yourself. Leave the rest.</p>
      {FACILITIES.map((facility) => {
        const { yes, ask = yes } = FACILITY_LOOKS[facility];
        const [theirs, ours] = [said(facility), own(facility)];
        const word = (has: boolean) => (has ? 'yes' : 'no');
        const hint = ours ? `You said ${word(ours.has)}` : theirs ? `One driver says ${word(theirs.has)}` : known[facility] !== undefined ? `Now: ${word(known[facility])}` : null;
        return (
          <fieldset key={facility} className="yes-no">
            <legend><FacilityIcon facility={facility} /><span>{ask}{hint && <small>{hint}</small>}</span></legend>
            {[true, false].map((has) => (
              <label key={String(has)}>
                <input
                  type="checkbox"
                  className="visually-hidden"
                  name={`${id}-${facility}`}
                  checked={answers[facility] === has}
                  onChange={() => {
                    setError(null);
                    // Choosing it again takes the answer back.
                    setAnswers(({ [facility]: before, ...rest }) => (before === has ? rest : { ...rest, [facility]: has }));
                  }}
                />
                <span>{has ? 'Yes' : 'No'}</span>
              </label>
            ))}
          </fieldset>
        );
      })}
      <p className="muted">
        Everyone can see your answers. By sending them you agree that we may add them to <a href="https://www.openstreetmap.org/about" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, the free map of the world, under <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">its open license</a>.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>Send</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
      </div>
    </form>
  );
}
