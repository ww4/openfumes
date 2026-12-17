import { useEffect, useState, type FormEvent } from 'react';
import type { Identity } from '../identity/identity.js';
import { checkAddress, getLightningAddress, ProfileError, setLightningAddress, type AddressCheck } from './lightning.js';

/** Rewards start this small, like zaps on Nostr, so a wallet that takes nothing smaller misses some of them */
export const SMALL_REWARD_SATS = 21;

/** What to tell the person about their wallet, or null when it takes small rewards */
export function walletWarning(check: AddressCheck | null): string | null {
  if (check === null) return 'Its wallet service did not answer, so we could not check that it can be paid. Check that the address is right.';
  if (!check.allowsNostr) return 'This wallet does not accept payments from Nostr, so rewards cannot be paid to it. Use another wallet.';
  if (check.minSats > SMALL_REWARD_SATS) {
    return `This wallet takes nothing under ${check.minSats.toLocaleString('en-US')} sats. Many rewards are smaller, often ${SMALL_REWARD_SATS} sats, and those cannot be paid to it. A wallet that takes 1 sat gets them all.`;
  }
  return null;
}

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
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setState('loading');
    void getLightningAddress(identity.pubkey).then((address) => {
      if (!current) return;
      setSaved(address);
      setText(address ?? '');
      setState('ready');
      // A wallet can change what it takes, so the saved address is checked each time too.
      if (address) void checkAddress(address).then((check) => { if (current && check) setWarning(walletWarning(check)); });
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
      setWarning(walletWarning(await checkAddress(text)));
    } catch (problem) {
      setError(problem instanceof ProfileError ? problem.message : 'It could not be saved. Try again in a moment.');
      setState('ready');
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <h3>Getting paid</h3>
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
          onChange={(e) => { setText(e.target.value); setState('ready'); setWarning(null); }}
        />
      </div>
      <p className="muted">Pledges you win are paid here. The address is public, like your reports. <a href="#faq/lightning">Where to get one</a></p>
      {error && <p className="error" role="alert">{error}</p>}
      {state === 'saved' && <p role="status">Saved.</p>}
      {warning && <p className="notice">{warning}</p>}
      <button type="submit" className="button secondary" disabled={state === 'saving' || !text.trim() || text.trim() === saved}>Save address</button>
    </form>
  );
}
