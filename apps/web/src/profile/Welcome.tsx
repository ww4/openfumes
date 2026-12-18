import { useEffect, useState } from 'react';
import { findExtension, switchToBrowserKey, switchToExtension, type Identity } from '../identity/identity.js';
import { SignerApp } from './SignerApp.js';

/**
 * The first time the app opens: an account made here, or the Nostr account the person already has. Asked before any key
 * is made, so that an invitation approves the account they will keep. A browser extension is looked for, and offered
 * first when there is one; a signer app on a phone cannot be seen from a web page, so it is always on offer.
 */
export function Welcome({ invited, onIdentity }: { invited: boolean; onIdentity: (identity: Identity) => void }) {
  const [extension, setExtension] = useState(() => window.nostr !== undefined);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    if (!extension) void findExtension().then((found) => { if (current && found) setExtension(true); });
    return () => { current = false; };
  }, [extension]);

  async function pick(change: () => Promise<Identity>) {
    setBusy(true);
    setRefused(false);
    try {
      onIdentity(await change());
    } catch {
      setRefused(true);
    } finally {
      setBusy(false);
    }
  }

  const fresh = (
    <button type="button" className={`button${extension ? ' secondary' : ''}`} disabled={busy} onClick={() => void pick(switchToBrowserKey)}>
      Start fresh
    </button>
  );
  return (
    <section className="stack" aria-label="Welcome">
      <h2>Welcome to OpenFumes</h2>
      {extension ? (
        <>
          <p>You have a Nostr extension in this browser. Report with the Nostr account you already have, or start a new one just for OpenFumes.</p>
          <button type="button" className="button" disabled={busy} onClick={() => void pick(switchToExtension)}>Use my Nostr account</button>
          {refused && <p className="error" role="alert">The extension did not share its account. Check that it is unlocked, or start fresh.</p>}
          {fresh}
          <p className="muted">A fresh account is kept in this browser, with no email or password.</p>
        </>
      ) : (
        <>
          <p>Reporting prices needs an account. OpenFumes keeps yours in this browser, with no email or password.</p>
          {fresh}
        </>
      )}
      {invited && <p className="muted">Your beta invitation goes to the account you pick here.</p>}
      <details>
        <summary>{extension ? 'Use a signer app instead' : 'Already use Nostr?'}</summary>
        <div className="stack">
          <p>Connect the account you already have. Its key stays where it is now.</p>
          <SignerApp onIdentity={onIdentity} />
        </div>
      </details>
      <p className="muted">You can switch accounts later, under You.</p>
    </section>
  );
}
