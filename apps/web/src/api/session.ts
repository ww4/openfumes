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

export function signInAgain(): void {
  location.assign(SIGN_IN);
}
