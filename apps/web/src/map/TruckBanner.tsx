import type { StationView } from '@openfumes/scorer/views';
import { useState } from 'react';
import { formatSats } from '../format.js';

interface Props {
  onOff: () => void;
  /** Stations around here that may be truck stops and still need a driver's answer. Left out, none are offered. */
  findQuestions?: () => Promise<StationView[]>;
  onOpen?: (station: StationView) => void;
  /** Opens the way to tell OpenStreetMap about a truck stop it does not have */
  onMissing?: () => void;
}

const SHOWN = 5;

/** Says that truck mode is on, and what it shows when asked. */
export function TruckBanner({ onOff, findQuestions, onOpen, onMissing }: Props) {
  const [open, setOpen] = useState(false);
  const [questions, setQuestions] = useState<StationView[] | 'loading' | 'failed' | null>(null);

  async function look() {
    if (!findQuestions) return;
    setQuestions('loading');
    try {
      setQuestions(await findQuestions());
    } catch (error) {
      console.warn('Could not ask for possible truck stops:', error);
      setQuestions('failed');
    }
  }

  return (
    <section className="truck-banner" aria-label="Truck Mode">
      <div className="truck-banner-head">
        <h2>Truck Mode</h2>
        <button type="button" className="truck-banner-more" aria-label="About truck mode" aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
          </svg>
        </button>
      </div>
      {open && (
        <div className="truck-banner-body">
          <p>
            Only stations known to have room for semi trucks, from <a href="https://wiki.openstreetmap.org/wiki/Key:hgv" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, drivers, and the store lists of truck stop chains. A hollow orange dot is a truck stop that only a chain's list has so far. If one is missing, turn off truck mode, open the station and use the pencil beside "At this station".
          </p>
          {findQuestions && questions === null && (
            <button type="button" className="link" onClick={() => void look()}>Possible truck stops around here</button>
          )}
          {questions === 'loading' && <p role="status">Looking…</p>}
          {questions === 'failed' && <p role="status">The server did not answer. Try again in a moment.</p>}
          {Array.isArray(questions) && (questions.length === 0 ? <p role="status">None around here that need an answer.</p> : (
            <>
              <p>These may be truck stops, but no driver has said yet. If you have been to one, open it and answer.</p>
              <ul className="truck-questions">
                {questions.slice(0, SHOWN).map((s) => (
                  <li key={s.id}>
                    <button type="button" className="link" onClick={() => { setOpen(false); onOpen?.(s); }}>{s.name}</button>
                    {s.truckSats !== undefined && <span>, {formatSats(s.truckSats)} for an answer</span>}
                  </li>
                ))}
              </ul>
            </>
          ))}
          {onMissing && <button type="button" className="link" onClick={() => { setOpen(false); onMissing(); }}>A truck stop that is not on the map</button>}
          <button type="button" className="link" onClick={onOff}>Turn off truck mode</button>
        </div>
      )}
    </section>
  );
}
