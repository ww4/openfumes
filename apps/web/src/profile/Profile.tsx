import type { PledgerRecord, ReporterView } from '@openfumes/scorer/views';
import { VERIFIED_MIN_PEOPLE } from '@openfumes/scoring';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { getPledger, getReporter } from '../api/client.js';
import { config } from '../config.js';
import type { Identity } from '../identity/identity.js';
import { MyPledges } from '../pledge/MyPledges.js';
import { Person } from '../ui/Person.js';
import { Verified } from '../ui/Verified.js';
import { WalletSettings } from '../wallet/WalletSettings.js';
import { Account } from './Account.js';
import { AccountHelp } from './AccountHelp.js';
import { Appearance } from './Appearance.js';
import { EarlierKeys } from './EarlierKeys.js';
import { Feedback } from './Feedback.js';
import { Leaderboard } from './Leaderboard.js';
import { LightningAddress } from './LightningAddress.js';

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
  const [help, setHelp] = useState(false);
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

  if (help) return <AccountHelp onClose={() => setHelp(false)} />;
  return (
    <div className="stack">
      {children}
      <EarlierKeys identity={identity} onMoved={() => setVersion((v) => v + 1)} />
      <h2>Your account</h2>
      <div>
        <p><Person pubkey={identity.pubkey} /></p>
        {reporter === 'failed' ? (
          <p>The server did not answer, so your points cannot be shown.</p>
        ) : (
          <p>
            <strong>{reporter?.points ?? '…'}</strong> points from <strong>{reporter?.accepted ?? '…'}</strong> accepted{' '}
            {reporter?.accepted === 1 ? 'report' : 'reports'}
          </p>
        )}
      </div>
      {waiting > 0 && <p className="notice">{waiting} waiting to send.</p>}
      {standing?.verified && <p><Verified /> Your pledges are verified, so they stand out on the map.</p>}
      {standing && !standing.verified && standing.paid + standing.open > 0 && (
        <p className="muted">Pay {VERIFIED_MIN_PEOPLE} different people and your pledges earn a check mark that makes them stand out on the map.</p>
      )}
      <p className="help-links">
        <button type="button" className="link" onClick={() => setHelp(true)}>How your account works</button>
        <a href="#faq">Questions and answers</a>
      </p>
      <Account identity={identity} onIdentity={onIdentity} />

      <MyPledges key={version} identity={identity} onWon={onWon} />
      <Leaderboard key={`leaders ${version}`} pubkey={identity.pubkey} />
      <LightningAddress identity={identity} owed={owedToMe} />
      <WalletSettings connected={walletConnected} onChange={onWallet} />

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
