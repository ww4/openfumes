import type { PledgerRecord, ReporterView } from '@openfumes/scorer/views';
import { VERIFIED_MIN_PEOPLE } from '@openfumes/scoring';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { getPledger, getReporter } from '../api/client.js';
import { config } from '../config.js';
import { exportNsec, importNsec, switchToBrowserKey, switchToExtension, type Identity } from '../identity/identity.js';
import { MyPledges } from '../pledge/MyPledges.js';
import { Person } from '../ui/Person.js';
import { Verified } from '../ui/Verified.js';
import { WalletSettings } from '../wallet/WalletSettings.js';
import { Appearance } from './Appearance.js';
import { EarlierKeys } from './EarlierKeys.js';
import { Feedback } from './Feedback.js';
import { Leaderboard } from './Leaderboard.js';
import { LightningAddress } from './LightningAddress.js';
import { SignerApp } from './SignerApp.js';

interface Props {
  identity: Identity;
  waiting: number;
  walletConnected: boolean;
  onWallet: (connected: boolean) => void;
  /** Claims to pay, shown first */
  children?: ReactNode;
  onIdentity: (identity: Identity) => void;
}

export function Profile({ identity, waiting, walletConnected, onWallet, onIdentity, children }: Props) {
  const [standing, setStanding] = useState<PledgerRecord | null>(null);
  /** Goes up when a move has changed what this key holds */
  const [version, setVersion] = useState(0);
  const [owedToMe, setOwedToMe] = useState(false);
  const onWon = useCallback((is: boolean) => setOwedToMe(is), []);
  const [reporter, setReporter] = useState<ReporterView | 'failed' | null>(null);

  useEffect(() => {
    let current = true;
    setReporter(null);
    getReporter(identity.pubkey).then(
      ({ data }) => { if (current) setReporter(data); },
      () => { if (current) setReporter('failed'); },
    );
    getPledger(identity.pubkey).then(({ data }) => { if (current) setStanding(data); }, () => {});
    return () => { current = false; };
  }, [identity.pubkey, version]);

  return (
    <div className="stack">
      {children}
      <EarlierKeys identity={identity} onMoved={() => setVersion((v) => v + 1)} />
      <h2>Your reports</h2>
      {reporter === 'failed' ? (
        <p>The server did not answer, so your points cannot be shown.</p>
      ) : (
        <p>
          <strong>{reporter?.points ?? '…'}</strong> points from <strong>{reporter?.accepted ?? '…'}</strong> accepted{' '}
          {reporter?.accepted === 1 ? 'report' : 'reports'}
        </p>
      )}
      {waiting > 0 && <p className="notice">{waiting} waiting to send.</p>}
      <p className="muted">You report as <Person pubkey={identity.pubkey} /></p>

      {standing?.verified && <p><Verified /> Your pledges are verified, so they stand out on the map.</p>}
      {standing && !standing.verified && standing.paid + standing.open > 0 && (
        <p className="muted">Pay {VERIFIED_MIN_PEOPLE} different people and your pledges earn a check mark that makes them stand out on the map.</p>
      )}
      <MyPledges key={version} identity={identity} onWon={onWon} />
      <Leaderboard key={`leaders ${version}`} pubkey={identity.pubkey} />
      <LightningAddress identity={identity} owed={owedToMe} />
      <WalletSettings connected={walletConnected} onChange={onWallet} />

      {identity.source === 'nip07' ? (
        <>
          <h2>Your key</h2>
          <p>Your key is kept by your Nostr extension. This browser keeps using this account, even if you change the one in the extension.</p>
          <SwitchKey label="Use the extension's current account" change={switchToExtension} onIdentity={onIdentity} />
          <SwitchKey label="Use a key in this browser instead" change={switchToBrowserKey} onIdentity={onIdentity} />
        </>
      ) : identity.source === 'remote' ? (
        <>
          <h2>Your key</h2>
          <p>Your key is kept by your signer app, which signs your reports. If it is off or offline, reports wait here until it answers.</p>
          <p className="muted">Switching disconnects the signer app. You can also remove OpenFumes in the app itself.</p>
          <SwitchKey label="Use a key in this browser instead" change={switchToBrowserKey} onIdentity={onIdentity} />
        </>
      ) : (
        <KeyBackup onIdentity={onIdentity} />
      )}

      <Appearance />
      <Feedback />

      <h2>About</h2>
      <p>OpenFumes has no ads, and we don't follow you around. We don't save your searches or your trips. Anyone can copy the data and run their own.</p>
      <ul className="links">
        <li><a href={`${config.apiUrl}/v1/export/reports.ndjson`}>Download every report</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>)</li>
        {config.sourceUrl && (
          <li><a href={config.sourceUrl}>Source code</a> (<a href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL 3.0 or later</a>)</li>
        )}
        <li>Stations © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></li>
        <li>Chargers from the US Department of Energy's <a href="https://afdc.energy.gov/stations">Alternative Fuels Data Center</a></li>
      </ul>
    </div>
  );
}

function KeyBackup({ onIdentity }: { onIdentity: (identity: Identity) => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function restore(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      onIdentity(await importNsec(text));
      setText('');
      setMessage('Key restored. Anything on your earlier key is offered at the top of this page.');
    } catch {
      setError('That is not a backup key. It should start with nsec1.');
    }
  }

  return (
    <>
      <h2>Your key</h2>
      <p>Your points belong to a secret key in this browser. Clearing the browser's data deletes it, so keep a copy somewhere safe. Anyone who has it can report as you.</p>
      <p className="muted">The app on your home screen can have another key than your browser. Use the same backup in both to be one person.</p>
      <button type="button" className="button secondary" onClick={() => void copyBackupKey().then(setMessage)}>Copy backup key</button>
      {message && <p role="status">{message}</p>}
      <form className="stack" onSubmit={restore}>
        <label htmlFor="restore-key">Use a key you saved earlier</label>
        <input id="restore-key" type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="nsec1…" />
        <p className="muted">This replaces the key in this browser. If that one has points, you can move them to the new key afterwards.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="button secondary" disabled={!text.trim()}>Restore key</button>
      </form>
      {window.nostr && <SwitchKey label="Use my Nostr extension's key" change={switchToExtension} onIdentity={onIdentity} />}
      <SignerApp onIdentity={onIdentity} />
    </>
  );
}

function SwitchKey({ label, change, onIdentity }: { label: string; change: () => Promise<Identity>; onIdentity: (identity: Identity) => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button type="button" className="button secondary" onClick={() => { setFailed(false); change().then(onIdentity, () => setFailed(true)); }}>{label}</button>
      {failed && <p className="error" role="alert">The extension did not share its key. Check that it is unlocked.</p>}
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
