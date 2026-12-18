import { useState, type FormEvent } from 'react';
import type { AccessState } from './access.js';

/** Asking to join the beta with the key this app uses. Someone approved by email does not need this: their link does it. */
export function AskToJoin({ access, onAsk, onClose }: { access: AccessState; onAsk: (contact: string, area: string) => Promise<void>; onClose: () => void }) {
  const [contact, setContact] = useState('');
  const [area, setArea] = useState('');
  const [state, setState] = useState<'writing' | 'sending' | 'failed'>('writing');

  async function send(e: FormEvent) {
    e.preventDefault();
    setState('sending');
    try {
      await onAsk(contact.trim(), area.trim());
      setState('writing');
    } catch {
      setState('failed');
    }
  }

  return (
    <section className="stack">
      <header className="sheet-header">
        <h2>{access.approved ? "You're in" : 'Join the beta'}</h2>
        <button type="button" className="link" onClick={onClose}>Back</button>
      </header>
      {access.approved && <p>This app can report prices now. Thanks for testing!</p>}
      {!access.approved && access.inviting && <p role="status">Checking your invitation…</p>}
      {!access.approved && !access.inviting && access.asked && (
        <p role="status">You asked to join. We let people in a few at a time, and this page says so when you are in. Nothing else to do.</p>
      )}
      {!access.approved && !access.inviting && !access.asked && (
        <form className="stack" onSubmit={(e) => void send(e)}>
          <p>Anyone can look around. Reporting prices, pledging sats and naming stations are for beta testers for now.</p>
          <p className="muted">
            You ask with this app's Nostr key, so there is no account or password to make. If you were emailed an invitation, open its link on this
            phone instead.
          </p>
          <label htmlFor="join-contact">How to reach you (optional)</label>
          <input id="join-contact" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email or npub" />
          <label htmlFor="join-area">Where you usually fill up (optional)</label>
          <input id="join-area" maxLength={80} value={area} onChange={(e) => setArea(e.target.value)} placeholder="Town or area" />
          {state === 'failed' && <p className="error" role="alert">That was not sent. Try again when you are online.</p>}
          <button type="submit" className="button" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Ask to join'}</button>
        </form>
      )}
    </section>
  );
}

/** The line under the map while this key cannot send yet */
export function accessLabel(access: AccessState): string {
  if (access.inviting) return 'Checking your invitation…';
  return access.asked ? 'Waiting to join' : 'Join to report';
}
