import { useCallback, useEffect, useRef, useState } from 'react';
import { checkWallet, type WalletCheck } from './nwc.js';

export type WalletState = WalletCheck | { kind: 'checking' } | { kind: 'failed' };

/**
 * Whether the connected wallet answers right now, for before someone taps Pay. Asked again when they come back to the
 * app, since that is how a wallet on the same phone gets started. Null while `active` is false.
 */
export function useWalletState(active: boolean): { state: WalletState | null; check: () => void } {
  const [state, setState] = useState<WalletState | null>(null);
  const latest = useRef(0);
  const running = useRef(false);
  const check = useCallback(() => {
    if (running.current) return;
    running.current = true;
    const mine = ++latest.current;
    const show = (next: WalletState) => { if (mine === latest.current) { running.current = false; setState(next); } };
    setState({ kind: 'checking' });
    checkWallet().then(show, () => show({ kind: 'failed' }));
  }, []);
  useEffect(() => {
    if (!active) return;
    check();
    const back = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      latest.current++; // the answer to a check under way no longer matters
      running.current = false;
      setState(null);
    };
  }, [active, check]);
  return { state, check };
}

/** Says why nothing can be paid yet and what to do about it. Nothing to say while the wallet is fine. */
export function WalletNotice({ state, onCheck }: { state: WalletState | null; onCheck: () => void }) {
  if (state === null || state.kind === 'ready' || state.kind === 'checking') return null;
  return (
    <section className="claim" role="status" aria-label="Your wallet">
      <Problem state={state} />
      <button type="button" className="button secondary" onClick={onCheck}>Check again</button>
    </section>
  );
}

function Problem({ state }: { state: Exclude<WalletState, { kind: 'ready' | 'checking' }> }) {
  if (state.kind === 'failed') return <p className="error">We could not check your wallet, so you can't pay right now. Reload the page and try again.</p>;
  if (state.kind === 'cannot_pay') {
    return <p className="error">Your wallet answers, but this connection isn't allowed to pay. Under <a href="#you/payment">Payment</a>, disconnect it and make one that can.</p>;
  }
  if (state.kind === 'relay_silent') {
    return <p className="error">We can't reach {state.relays.join(' or ')}, which carries messages to your wallet, so you can't pay right now. Check your internet connection. If you use a VPN, try it without.</p>;
  }
  const primal = state.relays.some((host) => host === 'primal.net' || host.endsWith('.primal.net'));
  return (
    <>
      <p className="error"><strong>Your wallet isn't answering, so you can't pay yet.</strong></p>
      {primal ? (
        <p>If it is Primal on Android, open Primal, go to Settings, then Wallet, and tap <strong>Start wallet service</strong>. If you don't see that, turn off <strong>Auto start wallet service</strong> first.</p>
      ) : (
        <p>Open your wallet app and leave it running.</p>
      )}
      <p>We check again when you come back here. <a href="#faq/wallet-silent">More help</a></p>
    </>
  );
}
