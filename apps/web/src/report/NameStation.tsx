import { cleanLink, cleanStationName, MAX_NAME_LENGTH, nameKey, type NameEvidence } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { POINTS_NAME } from '@openfumes/scoring';
import { useId, useState, type FormEvent } from 'react';
import { Evidence } from './Evidence.js';
import { OsmConsent } from './OsmConsent.js';

interface Props {
  station: StationView;
  /** Every key of this person, to tell their own word from someone else's. Null until known. */
  mine: ReadonlySet<string> | null;
  /** The name on a receipt this person just scanned */
  receiptName?: string | null;
  /** Queue the name and try to send it. `left` counts what is still waiting. */
  onName: (name: string, evidence: NameEvidence) => Promise<{ left: number }>;
}

const SIGN: NameEvidence = { from: 'sign' };

/** Asks what a station is called when nobody knows, and lets a name that drivers gave be checked and corrected. */
export function NameStation({ station, mine: ownKeys, receiptName = null, onName }: Props) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<{ name: string; waiting: boolean } | null>(null);
  const id = useId();

  if (station.nameSource === 'osm' || station.nameSource === 'chain' || ownKeys === null) return null;
  const mine = said?.name ?? station.nameSuggestions.find((s) => ownKeys.has(s.by))?.name ?? null;
  const others = station.nameSuggestions.filter((s) => !ownKeys.has(s.by));

  async function send(name: string, evidence: NameEvidence) {
    setBusy(true);
    setError(null);
    try {
      const { left } = await onName(name, evidence);
      setSaid({ name, waiting: left > 0 });
      setTyping(false);
      setText('');
      setPage('');
    } catch {
      setError('This browser could not save the name. Check that site storage is allowed.');
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = cleanStationName(text);
    const url = cleanLink(page);
    if (!name) setError('Type the name of the station, such as Marathon.');
    else if (page.trim() && !url) setError('That link does not work here. It should start with https://.');
    else void send(name, url ? { from: 'link', url } : SIGN);
  }

  const known = mine ?? (station.nameSource === 'drivers' ? station.name : null);
  const fromReceipt = receiptName !== null && (known === null || nameKey(known) !== nameKey(receiptName)) && (
    <div className="suggestion">
      <p>Your receipt says <strong><bdi>{receiptName}</bdi></strong>.</p>
      <button type="button" className="button secondary" disabled={busy} onClick={() => void send(receiptName, { from: 'receipt' })}>Use this name</button>
      <p className="muted"><OsmConsent what="it" /></p>
    </div>
  );
  const form = (
    <form className="stack" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name of the station</label>
        <input id={`${id}-name`} value={text} maxLength={MAX_NAME_LENGTH} autoComplete="off" autoCapitalize="words" onChange={(e) => { setText(e.target.value); setError(null); }} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-page`}>Link to its page, if you are not there</label>
        <input id={`${id}-page`} type="text" inputMode="url" placeholder="https://" value={page} autoComplete="off" onChange={(e) => { setPage(e.target.value); setError(null); }} />
      </div>
      <p className="muted">A Google Maps listing or the station's own website lets others check the name. Leave it empty if you can see the sign. Everyone can see the link. <OsmConsent what="it" /></p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>Send name</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => { setTyping(false); setError(null); }}>Cancel</button>
      </div>
    </form>
  );

  if (station.nameSource === 'drivers') {
    if (typing) return <section className="claim" aria-label="Station name">{form}</section>;
    return (
      <div className="muted">
        {said ? `Thanks. You said this is ${said.name}. It changes when more drivers say so.` : <>Named by drivers. <button type="button" className="link" onClick={() => setTyping(true)}>Wrong name?</button></>}
        {station.nameLinks.map((url) => <Evidence key={url} url={url} />)}
        {fromReceipt}
      </div>
    );
  }

  return (
    <section className="claim" aria-label="Station name">
      {mine !== null && !typing ? (
        <>
          <p role="status">
            {said?.waiting ? `Saved: ${mine}. It will send when you are back online.` : `You named this station ${mine}. Everyone can see it now, marked as not confirmed until another driver agrees.`}
          </p>
          {fromReceipt}
          <button type="button" className="link" onClick={() => setTyping(true)}>Change it</button>
        </>
      ) : (
        <>
          <h3>{others.length > 0 ? 'Is the name right?' : 'What is this station called?'}</h3>
          {typing ? form : (
            <>
              {others.length === 0 && <p className="muted">The name shows right away. Name it first and earn {POINTS_NAME} points once another driver agrees.</p>}
              {fromReceipt}
              {others.map((s) => (
                <div className="suggestion" key={s.name}>
                  <p>Another driver says <strong><bdi>{s.name}</bdi></strong>.</p>
                  {s.link && <Evidence url={s.link} />}
                  <button type="button" className="button secondary" disabled={busy} onClick={() => void send(s.name, SIGN)}>I see that sign</button>
                  {s.link && (
                    <button type="button" className="button secondary" disabled={busy} onClick={() => void send(s.name, { from: 'link', url: s.link! })}>The page shows that name</button>
                  )}
                </div>
              ))}
              {others.length > 0 && !fromReceipt && <p className="muted"><OsmConsent what="it" /></p>}
              {error && <p className="error" role="alert">{error}</p>}
              <button type="button" className={others.length > 0 || fromReceipt ? 'link' : 'button secondary'} onClick={() => setTyping(true)}>{others.length > 0 || fromReceipt ? 'It has another name' : 'Add its name'}</button>
            </>
          )}
        </>
      )}
    </section>
  );
}
