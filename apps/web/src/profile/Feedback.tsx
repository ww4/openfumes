import { useState, type FormEvent } from 'react';
import { sendFeedback } from '../api/client.js';
import { config } from '../config.js';
import { loadSetting, saveSetting } from '../settings.js';

const DRAFT = 'feedback-draft';

/** What the person can send along about their device. Shown to them first. */
const device = () => `${navigator.userAgent}, ${innerWidth}×${innerHeight}`;

/** Write to whoever runs this copy. */
export function Feedback() {
  const [message, setMessage] = useState(() => loadSetting(DRAFT) ?? '');
  const [contact, setContact] = useState('');
  const [withDevice, setWithDevice] = useState(true);
  const [state, setState] = useState<'writing' | 'sending' | 'sent' | 'failed'>('writing');
  const issues = config.sourceUrl?.startsWith('https://github.com/') ? `${config.sourceUrl}/issues` : null;
  if (!config.feedback && !issues) return null;

  const write = (text: string) => {
    setMessage(text);
    saveSetting(DRAFT, text); // so that looking something up on the map does not lose it
  };

  async function send(e: FormEvent) {
    e.preventDefault();
    setState('sending');
    try {
      await sendFeedback({ message, contact, device: withDevice ? device() : '' });
      write('');
      setState('sent');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      <h3>Feedback</h3>
      {config.feedback && state === 'sent' && (
        <>
          <p role="status" className="notice">Sent. Thank you!</p>
          <button type="button" className="button secondary" onClick={() => setState('writing')}>Write another</button>
        </>
      )}
      {config.feedback && state !== 'sent' && (
        <form className="stack" onSubmit={(e) => void send(e)}>
          <label htmlFor="feedback">What works, what doesn't, what is missing?</label>
          <textarea id="feedback" rows={5} maxLength={5000} value={message} onChange={(e) => write(e.target.value)} />
          <label htmlFor="feedback-contact">How to reach you (optional)</label>
          <input id="feedback-contact" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email or npub" />
          <label className="check">
            <input type="checkbox" checked={withDevice} onChange={(e) => setWithDevice(e.target.checked)} />
            Say which browser I use
          </label>
          {withDevice && <p className="muted">{device()}</p>}
          <p className="muted">This goes to the people who run this site. It is not posted on Nostr.</p>
          {state === 'failed' && <p className="error" role="alert">That was not sent. Your text is still here, so try again when you are online.</p>}
          <button type="submit" className="button secondary" disabled={!message.trim() || state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send feedback'}</button>
        </form>
      )}
      {issues && <p className="muted">{config.feedback ? 'To discuss it in public instead' : 'Tell us what works and what does not'}, <a href={issues}>open an issue on GitHub</a>.</p>}
    </>
  );
}
