import * as nip19 from 'nostr-tools/nip19';
import { useState, type FormEvent } from 'react';
import { requestNow } from '../api/client.js';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { loadSetting, saveSetting } from '../settings.js';

const KIND_HTTP_AUTH = 27235;
/** What this phone told the server, for showing here. The server never tells it back. */
const SAVED = 'messages-to';

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A key as people paste it, npub or hex, as hex; null if it is not one */
export function keyOf(text: string): string | null {
  const value = text.trim().replace(/^nostr:/, '');
  if (/^[0-9a-f]{64}$/.test(value)) return value;
  try {
    const decoded = nip19.decode(value);
    if (decoded.type === 'npub') return decoded.data;
    if (decoded.type === 'nprofile') return decoded.data.pubkey;
  } catch { /* not one */ }
  return null;
}

async function tell(identity: Identity, to: string | null): Promise<void> {
  const auth = await identity.sign({
    kind: KIND_HTTP_AUTH, created_at: unixNow(), content: '',
    tags: [['u', `${location.origin}/v1/message-to`], ['method', 'POST'], ['payload', await sha256(JSON.stringify([to]))]],
  });
  await requestNow('/v1/message-to', { auth, to });
}

/**
 * Where the private messages about pledges go, when this key reads none: one the app made, say. It goes to this server
 * only, signed by this key, and is never published, so nobody else can tell that the two keys belong together.
 */
export function MessagesTo({ identity }: { identity: Identity }) {
  const [saved, setSaved] = useState(() => loadSetting(`${SAVED}-${identity.pubkey}`) ?? '');
  const [text, setText] = useState(saved);
  const [state, setState] = useState<'ready' | 'saving' | 'failed'>('ready');
  const to = text.trim() ? keyOf(text) : null;
  const bad = text.trim() !== '' && to === null;
  const same = to === identity.pubkey;

  async function save(e: FormEvent, clear = false) {
    e.preventDefault();
    setState('saving');
    try {
      await tell(identity, clear || same ? null : to);
      const kept = clear || same || !to ? '' : nip19.npubEncode(to);
      saveSetting(`${SAVED}-${identity.pubkey}`, kept);
      setSaved(kept);
      setText(kept);
      setState('ready');
    } catch {
      setState('failed');
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <h3>Messages about your pledges</h3>
      <p className="muted">
        When someone earns sats you pledged, OpenFumes sends you a private Nostr message. If you don't read messages with this account, for one the
        app made for you, give the npub you do read them with.
      </p>
      <label htmlFor="messages-to">Send them to (optional)</label>
      <input id="messages-to" value={text} onChange={(e) => setText(e.target.value)} placeholder="npub1…" autoComplete="off" spellCheck={false} />
      {bad && <p className="error" role="alert">That is not an npub.</p>}
      <p className="muted">This goes only to this server. It is never posted, so nobody else can tell that the two accounts are yours.</p>
      {state === 'failed' && <p className="error" role="alert">That was not saved. Try again when you are online.</p>}
      <div className="actions">
        <button type="submit" className="button secondary" disabled={bad || state === 'saving' || text.trim() === saved}>{state === 'saving' ? 'Saving…' : 'Save'}</button>
        {saved && <button type="button" className="button secondary" disabled={state === 'saving'} onClick={(e) => void save(e, true)}>Send them here instead</button>}
      </div>
    </form>
  );
}
