import { PASS_MIN_DAYS } from '@openfumes/scoring';
import { useEffect, useRef } from 'react';
import { LINKS } from '../help/links.js';
import { Out } from '../ui/Out.js';

/** What an account here is. The longer answers are in the FAQ. */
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

      <h3>No sign-up</h3>
      <p>OpenFumes makes an account the first time you open it, or uses the one in your Nostr extension. It has no email or password. It signs the prices you report, which is how your points add up.</p>

      <h3>Your backup key</h3>
      <p>The account is kept on your device, and we have no copy. If the browser's data is cleared or the device is lost, only the backup key brings it back. Save it in a password manager and keep it private, because anyone who has it can use your account. <a href="#faq/backup">How to back up</a></p>

      <h3>Other devices</h3>
      <p>Each browser starts with its own account, and so can the app on your home screen. Restore from your backup key to use one account on all of them. <a href="#faq/devices">More about devices</a></p>

      <h3>What is public</h3>
      <p>Reports are public and permanent. They show your account, the station and the time. People see a short code, or your name if the account has a Nostr profile. <a href="#faq/private">More about privacy</a></p>

      <h3>Anonymous reports</h3>
      <p>After reporting on {PASS_MIN_DAYS} different days, you can send reports that don't show your account. They earn no points or rewards. <a href="#faq/anonymous">How anonymous reports work</a></p>

      <h3>Rewards</h3>
      <p>Some stations have a reward for reporting a price, paid in bitcoin. To receive one, add a Lightning address. <a href="#faq/lightning">Where to get one</a></p>
      <p>To offer a reward yourself, connect a wallet. It is separate from your account. <a href="#faq/wallet">Which wallets work</a></p>

      <h3>Nostr</h3>
      <p>OpenFumes is built on Nostr, an open network that many apps share. You don't need to know Nostr to use OpenFumes, but <Out href={LINKS.nostr}>here is where to learn more</Out>. If you already have a Nostr account, <a href="#faq/nostr-account">you can use it here</a>.</p>

      <a className="button secondary" href="#faq">All questions and answers</a>
      <button type="button" className="button" onClick={onClose}>Back to your account</button>
    </section>
  );
}
