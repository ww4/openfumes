import type { StationView } from '@openfumes/scorer/views';
import { useState } from 'react';
import { formatSats } from '../format.js';
import { OsmConsent } from '../report/OsmConsent.js';

/** Where the hint comes from, in words */
const HINTS: Record<string, string> = {
  osm_score: 'what is around it on OpenStreetMap, such as a truck lot, a scale or showers',
  atp: "the brand's own list of its stores",
  natsn_lead: "a truck stop network's directory",
};

interface Props {
  station: StationView;
  /** Whether this person already said, so the question is not asked again */
  answered: boolean;
  /** Sends the answer. `left` counts what is still waiting to go out. */
  onAnswer: (has: boolean) => Promise<{ left: number }>;
  /** Opens the pledge form, set to whether semis can fill up */
  onPledge: () => void;
}

/**
 * Asks a driver whether semis can fill up at a station that may be a truck stop, or where someone has put up sats for the
 * answer. The answer is the same one the "At this station" box takes (kind 3667), so two drivers who agree settle it.
 */
export function TruckQuestion({ station, answered, onAnswer, onPledge }: Props) {
  const [note, setNote] = useState<string | null>(answered ? 'You answered this. It counts once a second driver agrees.' : null);
  const [busy, setBusy] = useState(false);
  const hints = (station.truckQuestion?.sources ?? []).flatMap((s) => (HINTS[s] ? [HINTS[s]] : []));

  async function answer(has: boolean) {
    setBusy(true);
    try {
      const { left } = await onAnswer(has);
      setNote(left > 0 ? 'Saved. It will send when you are back online.' : 'Thanks. It counts once a second driver agrees.');
    } catch {
      setNote('This browser could not save your answer. Check that site storage is allowed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="truck-question" aria-label="Can a semi fill up here?">
      <h3>Can a semi fill up here?</h3>
      {hints.length > 0 && <p>This may be a truck stop, going by {hints.join(' and ')}. No driver has said yet.</p>}
      {station.truckSats !== undefined && (
        <p><strong>{formatSats(station.truckSats)}</strong> to the driver whose answer settles it: the second one to agree, yes or no.</p>
      )}
      {note ? <p role="status">{note}</p> : (
        <>
          <div className="actions">
            <button type="button" className="button" disabled={busy} onClick={() => void answer(true)}>Yes, semis can</button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => void answer(false)}>No</button>
          </div>
          <p className="muted">Yes means a semi can pull in, fill up with diesel and get back out. Answer only if you have been here. <OsmConsent what="it" /></p>
        </>
      )}
      <button type="button" className="link" onClick={onPledge}>Put up sats for an answer</button>
    </section>
  );
}
