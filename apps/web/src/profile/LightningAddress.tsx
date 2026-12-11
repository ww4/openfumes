import { useEffect, useState, type FormEvent } from 'react';
import type { Identity } from '../identity/identity.js';
import { getLightningAddress, ProfileError, setLightningAddress } from './lightning.js';

interface Props {
  identity: Identity;
  /** Whether someone is waiting to pay this person */
  owed: boolean;
}

/** Where the person is paid when they win a pledge. */
export function LightningAddress({ identity, owed }: Props) {
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'saved'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setState('loading');
    void getLightningAddress(identity.pubkey).then((address) => {
      if (!current) return;
      setSaved(address);
      setText(address ?? '');
      setState('ready');
    });
    return () => { current = false; };
  }, [identity.pubkey]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setState('saving');
    try {
      await setLightningAddress(identity, text);
      setSaved(text.trim());
      setState('saved');
    } catch (problem) {
      setError(problem instanceof ProfileError ? problem.message : 'It could not be saved. Try again in a moment.');
      setState('ready');
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <h2>Getting paid</h2>
      {owed && !saved && state !== 'loading' && <p className="notice">You won sats. Add a Lightning address so you can be paid.</p>}
      <div className="field">
        <label htmlFor="lightning-address">Lightning address</label>
        <input
          id="lightning-address"
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          placeholder={state === 'loading' ? 'Looking it up…' : 'you@wallet.com'}
          value={text}
          onChange={(e) => { setText(e.target.value); setState('ready'); }}
        />
      </div>
      <p className="muted">Pledges you win are paid here. The address is public, like your reports. <a href="#faq/lightning">Where to get one</a></p>
      {error && <p className="error" role="alert">{error}</p>}
      {state === 'saved' && <p role="status">Saved.</p>}
      <button type="submit" className="button secondary" disabled={state === 'saving' || !text.trim() || text.trim() === saved}>Save address</button>
    </form>
  );
}
