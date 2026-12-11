import { PASS_MIN_DAYS } from '@openfumes/scoring';
import { useEffect, useRef } from 'react';

/** What an account here is, for someone who has never heard of Nostr. */
export function AccountHelp({ onClose }: { onClose: () => void }) {
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = top.current?.closest('.panel');
    if (panel) panel.scrollTop = 0;
  }, []);
  return (
    <section className="stack" ref={top}>
      <header className="sheet-header">
        <h2>How your account works</h2>
        <button type="button" className="link" onClick={onClose}>Back</button>
      </header>

      <h3>You already have one</h3>
      <p>OpenFumes made you an account the first time you opened it. There is no sign-up, email or password. It signs every price you report, like a stamp, and that is how your points add up.</p>

      <h3>Keep a copy of it</h3>
      <p>Your account is saved in your browser. If you clear your browser's data or lose your phone, it is gone, and nobody can get it back for you, not even us.</p>
      <p>So save your backup key in a password manager. Don't share it, because anyone who has it can use your account.</p>

      <h3>More than one phone or browser</h3>
      <p>Each one starts with an account of its own, and so can the app on your home screen. To be the same person everywhere, restore from your backup key on the others.</p>

      <h3>What other people can see</h3>
      <p>Reports are public and permanent. Anyone can see which prices one account reported, where and when. People see a short code in place of your name, unless you gave the account a name on Nostr.</p>

      <h3>Reporting anonymously</h3>
      <p>After you have reported on {PASS_MIN_DAYS} different days, you can send a report without your account on it. It can't be connected to your other reports, so it earns no points or rewards.</p>

      <h3>Rewards and wallets</h3>
      <p>People can offer a reward for a fresh price, called a pledge. It is paid in bitcoin. To be paid, add your Lightning address, which is like an email address for money. You get one from a wallet app.</p>
      <p>You only connect a wallet to offer rewards yourself. A wallet is not an account. It lets OpenFumes pay what you offered, and you can set a limit in the wallet.</p>

      <h3>What is Nostr?</h3>
      <p>It is an open network that many apps share, and OpenFumes is built on it. If you have never heard of it, you can ignore it.</p>
      <p>If you already have a Nostr account, you can use it here. A browser extension or a signer app is only another place to keep the same kind of account.</p>

      <button type="button" className="button" onClick={onClose}>Back to your account</button>
    </section>
  );
}
