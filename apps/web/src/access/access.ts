// Whether this key may send, while the server is in beta, and asking for that. Someone approved by email gets a link
// with a code; opening it sends the code with this key, and the server lets the key in without anyone looking.
import type { AccessView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestNow } from '../api/client.js';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { loadSetting, saveSetting } from '../settings.js';

const KIND_HTTP_AUTH = 27235;
/** An invitation code from a link, kept until it reached the server */
const INVITE = 'invite';
const INVITE_IN_LINK = /^#invite=([A-Za-z0-9_-]{16,64})$/;
/** How often to look again while waiting: soon after asking with an invitation, which is let in within seconds, else rarely */
const SOON_MS = 5_000;
const LATER_MS = 5 * 60_000;
const SOON_TRIES = 12;

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Takes an invitation code out of the address, so it is not left in the history or shared by accident. */
export function takeInvite(): string | null {
  const found = INVITE_IN_LINK.exec(location.hash)?.[1];
  if (found) {
    saveSetting(INVITE, found);
    history.replaceState(null, '', location.pathname + location.search);
  }
  return loadSetting(INVITE);
}

export function accessOf(pubkey: string): Promise<AccessView> {
  return requestNow<AccessView>(`/v1/access/${pubkey}`);
}

/** Asks for access with this key, signed as in NIP-98, with whatever the person wrote and an invitation code if any. */
export async function askAccess(identity: Identity, asked: { contact: string; area: string; invite: string | null }): Promise<AccessView> {
  const auth = await identity.sign({
    kind: KIND_HTTP_AUTH, created_at: unixNow(), content: '',
    tags: [['u', `${location.origin}/v1/access`], ['method', 'POST'], ['payload', await sha256(JSON.stringify([asked.contact, asked.area, asked.invite]))]],
  });
  const answer = await requestNow<AccessView>('/v1/access', { auth, ...asked });
  if (asked.invite) saveSetting(INVITE, '');
  return answer;
}

export type AccessState = AccessView & {
  /** Let in while the app was open, to say so once */
  justApproved: boolean;
  /** An invitation code is on its way or being checked */
  inviting: boolean;
};

/**
 * What this key may do, looked at when the app opens, comes back into view, and now and then while it waits. Null until
 * the server answered, and while it cannot be reached: then nothing is held back, and the relay says no if it must.
 */
export function useAccess(identity: Identity | null, enabled: boolean) {
  const [access, setAccess] = useState<AccessState | null>(null);
  const tries = useRef(0);
  const before = useRef<boolean | null>(null);

  const show = useCallback((view: AccessView, inviting = false) => {
    const justApproved = before.current === false && view.approved;
    before.current = view.approved;
    setAccess((now) => ({ ...view, inviting, justApproved: justApproved || (now?.justApproved ?? false) }));
  }, []);

  const look = useCallback(async () => {
    if (!identity) return;
    const view = await accessOf(identity.pubkey).catch(() => null);
    if (view) show(view, !view.approved && tries.current > 0 && tries.current < SOON_TRIES);
  }, [identity, show]);

  useEffect(() => {
    if (!enabled || !identity) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      if (stopped) return;
      const soon = tries.current > 0 && tries.current < SOON_TRIES;
      timer = setTimeout(async () => {
        if (soon) tries.current += 1;
        await look();
        next();
      }, soon ? SOON_MS : LATER_MS);
    };
    void (async () => {
      const invite = takeInvite();
      if (invite) {
        const view = await askAccess(identity, { contact: '', area: '', invite }).catch(() => null);
        if (view && !view.approved) tries.current = 1;
        if (view) show(view, !view.approved);
      }
      await look();
      next();
    })();
    const onVisible = () => { if (document.visibilityState === 'visible') void look(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, identity, look, show]);

  const ask = useCallback(async (contact: string, area: string) => {
    if (!identity) throw new Error('No key yet');
    show(await askAccess(identity, { contact, area, invite: null }));
  }, [identity, show]);

  const seen = useCallback(() => setAccess((now) => (now ? { ...now, justApproved: false } : now)), []);

  /** Whether this key may send. Unknown counts as yes. */
  const mayReport = access === null || access.approved;
  return { access, mayReport, ask, seen };
}
