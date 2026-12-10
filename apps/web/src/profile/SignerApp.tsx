import { useEffect, useRef, useState, type FormEvent } from 'react';
import { switchToRemote, type Identity } from '../identity/identity.js';
import type { RemoteLink } from '../identity/remote.js';

type State = { uri: string; qr: string } | 'failed' | null;

/** Connect an app that keeps the person's Nostr key, such as Amber. */
export function SignerApp({ onIdentity }: { onIdentity: (identity: Identity) => void }) {
  const [invitation, setInvitation] = useState<State>(null);
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [approval, setApproval] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef<AbortController | null>(null);
  useEffect(() => () => waiting.current?.abort(), []);

  const use = async (found: RemoteLink) => onIdentity(await switchToRemote(found));

  async function start() {
    waiting.current?.abort();
    const controller = (waiting.current = new AbortController());
    setError(null);
    try {
      const [{ invite }, { default: qrcode }] = await Promise.all([import('../identity/remote.js'), import('qrcode-generator')]);
      const { uri, connected } = invite(controller.signal);
      const code = qrcode(0, 'L');
      code.addData(uri);
      code.make();
      setInvitation({ uri, qr: code.createDataURL(4, 16) });
      await use(await connected);
    } catch {
      if (!controller.signal.aborted) setInvitation('failed');
    }
  }

  function cancel() {
    waiting.current?.abort();
    setInvitation(null);
    setError(null);
    setApproval(null);
  }

  async function paste(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { connectByLink, NotALink } = await import('../identity/remote.js');
    try {
      const found = await connectByLink(link, setApproval);
      waiting.current?.abort();
      await use(found);
    } catch (failure) {
      setError(failure instanceof NotALink ? 'That is not a signer link. It should start with bunker://.' : 'The signer app did not answer. Check that it is open and online, then make a new link there.');
    } finally {
      setBusy(false);
      setApproval(null);
    }
  }

  if (!invitation) {
    return (
      <>
        <button type="button" className="button secondary" onClick={() => void start()}>Use a signer app</button>
        <p className="muted">For people who keep their Nostr key in an app such as Amber. The key stays there.</p>
      </>
    );
  }
  return (
    <section className="stack" aria-label="Connect a signer app">
      <h3>Connect a signer app</h3>
      {invitation === 'failed' ? (
        <>
          <p className="error" role="alert">No signer app connected.</p>
          <button type="button" className="button" onClick={() => void start()}>Try again</button>
        </>
      ) : (
        <>
          <a className="button" href={invitation.uri}>Open signer app</a>
          <p role="status">Approve OpenFumes there, then come back here.</p>
          <p>Is it on another phone? Scan this with it:</p>
          <img className="qr" src={invitation.qr} alt="QR code to connect a signer app" />
        </>
      )}
      <form className="stack" onSubmit={(e) => void paste(e)}>
        <label htmlFor="signer-link">Or paste a link from the signer app</label>
        <input id="signer-link" type="password" autoComplete="off" value={link} onChange={(e) => setLink(e.target.value)} placeholder="bunker://…" />
        {error && <p className="error" role="alert">{error}</p>}
        {approval && <p role="status"><a href={approval} target="_blank" rel="noopener noreferrer">Approve it on the signer's page</a></p>}
        <button type="submit" className="button secondary" disabled={busy || !link.trim()}>{busy ? 'Connecting…' : 'Connect'}</button>
      </form>
      <button type="button" className="link" onClick={cancel}>Cancel</button>
    </section>
  );
}
