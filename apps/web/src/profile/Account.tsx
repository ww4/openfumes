import { useState, type FormEvent } from 'react';
import { exportNsec, importNsec, switchToBrowserKey, switchToExtension, type Identity } from '../identity/identity.js';
import { SignerApp } from './SignerApp.js';

interface Props {
  identity: Identity;
  onIdentity: (identity: Identity) => void;
}

/**
 * Where the person's account is kept, and how to keep it. People read "account" everywhere, and "key" only for the
 * backup, since most of them have never heard of Nostr.
 */
export function Account({ identity, onIdentity }: Props) {
  if (identity.source === 'local') return <BrowserAccount onIdentity={onIdentity} />;
  return (
    <>
      {identity.source === 'nip07' ? (
        <p>Your account is kept by your Nostr extension. This browser stays on this account, even if you switch accounts in the extension.</p>
      ) : (
        <p>Your account is kept by your signer app, which signs your reports. If it is off or offline, reports wait here until it answers.</p>
      )}
      <p>Your backup key (nsec) is there too. OpenFumes can't read it, so save a copy from the {identity.source === 'nip07' ? 'extension' : 'app'}.</p>
      <details>
        <summary>Switch accounts</summary>
        <div className="stack">
          {identity.source === 'nip07' && <Switch label="Use the extension's current account" change={switchToExtension} onIdentity={onIdentity} />}
          <Switch label="Use an account kept in this browser" change={switchToBrowserKey} onIdentity={onIdentity} />
          {identity.source === 'remote' && <p className="muted">This disconnects the signer app. You can also remove OpenFumes in the app itself.</p>}
        </div>
      </details>
    </>
  );
}

function BrowserAccount({ onIdentity }: { onIdentity: (identity: Identity) => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function restore(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      onIdentity(await importNsec(text));
      setText('');
      setRestored(true);
    } catch {
      setError('That is not a backup key. It should start with nsec1.');
    }
  }

  return (
    <>
      <p>Your account is saved in this browser. There is no password to reset, so keep your backup key somewhere safe, such as a password manager.</p>
      <button type="button" className="button secondary" onClick={() => void copyBackupKey().then(setMessage)}>Copy backup key</button>
      {message && <p role="status">{message}</p>}
      <details>
        <summary>Restore from a backup key</summary>
        <form className="stack" onSubmit={restore}>
          <p>To use your account from another phone or browser, copy the backup key there and paste it here.</p>
          <label htmlFor="restore-key">Backup key</label>
          <input id="restore-key" type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="nsec1…" />
          <p className="muted">This replaces the account in this browser. If that one has points, you can move them over afterwards.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="button secondary" disabled={!text.trim()}>Use this account</button>
          {restored && <p role="status">Done. If your earlier account had points, you can move them at the top of this page.</p>}
        </form>
      </details>
      <details>
        <summary>Already use Nostr?</summary>
        <div className="stack">
          <p>You can use the account you already have. Its key stays where it is now.</p>
          {window.nostr && <Switch label="Use my browser extension" change={switchToExtension} onIdentity={onIdentity} />}
          <SignerApp onIdentity={onIdentity} />
        </div>
      </details>
    </>
  );
}

function Switch({ label, change, onIdentity }: { label: string; change: () => Promise<Identity>; onIdentity: (identity: Identity) => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button type="button" className="button secondary" onClick={() => { setFailed(false); change().then(onIdentity, () => setFailed(true)); }}>{label}</button>
      {failed && <p className="error" role="alert">The extension did not share its account. Check that it is unlocked.</p>}
    </>
  );
}

/** Put the backup key on the clipboard and return what to tell the person. */
export async function copyBackupKey(): Promise<string> {
  try {
    await navigator.clipboard.writeText((await exportNsec()) ?? '');
    return 'Copied. Paste it into your password manager.';
  } catch {
    return 'This browser blocked copying. Allow clipboard access and try again.';
  }
}
