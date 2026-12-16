// A copy of the app can be kept behind a login that is not its own, such as Cloudflare Access. That login can end while
// the app stays open, or opens from its saved copy, and then every request fails.

/** Makes Cloudflare Access answer 401 when the login has ended, instead of sending the request to a login page */
export const ASK_FOR_401 = { 'X-Requested-With': 'XMLHttpRequest' };

/** Not part of the saved app, so opening it reaches the login. The server sends it back to the app after that. */
const SIGN_IN = '/sign-in';

type Listener = (ended: boolean) => void;
const listeners = new Set<Listener>();

/** Says whether the server let the last request through. Returns a function to stop listening. */
export function onLoginEnded(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function setLoginEnded(ended: boolean): void {
  for (const listener of listeners) listener(ended);
}

/**
 * Ask whether the login still lets requests through, so that people hear it has ended before they type a price, not
 * when they send it. Says nothing when the server cannot be reached, since that is not about the login.
 */
export async function checkLogin(apiUrl = ''): Promise<void> {
  if (apiUrl !== '') return; // a server on another host has no login of ours in front of it
  try {
    const res = await fetch('/v1/health', { headers: ASK_FOR_401, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    setLoginEnded(res.status === 401);
  } catch {
    // offline, or the network is blocking us
  }
}

export function signInAgain(): void {
  location.assign(SIGN_IN);
}
