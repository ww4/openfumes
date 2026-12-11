import { useSyncExternalStore } from 'react';

// What is open in the You tab, and the FAQ over the app, are in the page's address. So the phone's back button goes
// back, and any screen can link there: `#you/payment`, `#faq/rewards`.
const FAQ = /^#faq(?:\/([a-z-]+))?$/;
const YOU = /^#you\/([a-z-]+)$/;

/** The address without the FAQ, which lies over whatever was open */
let under = '';

function behind(): string {
  if (!FAQ.test(location.hash)) under = location.hash;
  return under;
}

function subscribe(tell: () => void): () => void {
  addEventListener('hashchange', tell);
  return () => removeEventListener('hashchange', tell);
}

/** Change the address in place. */
function replace(hash: string): void {
  history.replaceState(null, '', location.pathname + location.search + hash);
  dispatchEvent(new HashChangeEvent('hashchange')); // replaceState does not say so itself
}

/** The question the FAQ is open at, '' when it is open at none, or null when it is closed. */
export function useFaq(): string | null {
  const match = FAQ.exec(useSyncExternalStore(subscribe, () => location.hash));
  return match ? match[1] ?? '' : null;
}

export function closeFaq(): void {
  replace(under);
}

/** The page that is open in the You tab, or null for its menu. */
export function useYouPage(): string | null {
  return YOU.exec(useSyncExternalStore(subscribe, behind))?.[1] ?? null;
}

export function closeYouPage(): void {
  if (behind() !== '') replace('');
}
