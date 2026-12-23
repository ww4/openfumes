import { MessagesTo } from './MessagesTo.js';
import type { Fuel } from '@openfumes/protocol';
import type { ClaimView, PledgerRecord, ReporterView, StationView } from '@openfumes/scorer/views';
import { VERIFIED_MIN_PEOPLE } from '@openfumes/scoring';
import { useEffect, useState, type ReactNode } from 'react';
import { useYouPage } from '../address.js';
import { getClaims, getPledger, getReporter } from '../api/client.js';
import { config } from '../config.js';
import type { Identity } from '../identity/identity.js';
import { MyPledges } from '../pledge/MyPledges.js';
import { Person } from '../ui/Person.js';
import { Verified } from '../ui/Verified.js';
import { WalletSettings } from '../wallet/WalletSettings.js';
import { WatchLists } from '../watch/WatchLists.js';
import { About } from './About.js';
import { Account } from './Account.js';
import { AccountHelp } from './AccountHelp.js';
import { Appearance } from './Appearance.js';
import { EarlierKeys } from './EarlierKeys.js';
import { Feedback } from './Feedback.js';
import { History } from './History.js';
import { Leaderboard } from './Leaderboard.js';
import { LightningAddress } from './LightningAddress.js';
import { RewardArrived } from '../reward/RewardArrived.js';

interface Props {
  identity: Identity;
  waiting: number;
  walletConnected: boolean;
  onWallet: (connected: boolean) => void;
  /** Rewards this person was paid and has not answered yet */
  news?: ClaimView[];
  onNewsSeen?: (claims: ClaimView[]) => void;
  /** Claims to pay, shown first */
  children?: ReactNode;
  onIdentity: (identity: Identity) => void;
  /** Opens a station on the map */
  onShowStation: (station: StationView) => void;
  /** For watch lists: the fuel to show, the stations on the map and along a route, and reporting a price */
  fuel?: Fuel;
  mapStations?: StationView[];
  routeStations?: StationView[];
  onReport?: (station: StationView) => void;
}

const ABOUT = config.feedback || config.sourceUrl ? 'Feedback and about' : 'About';
const MENU: [address: string, name: string, about: string][] = [
  ['#you/account', 'Account', 'Backup, other devices and Nostr'],
  ['#you/history', 'History', 'Prices you reported and rewards you won'],
  ['#you/watch', 'Watch lists', 'Stations you keep an eye on, and rewards for them'],
  ['#you/payment', 'Payment', 'Getting paid, and paying for pledges'],
  ['#you/about', ABOUT, config.feedback || config.sourceUrl ? 'Tell us what works and what does not' : 'Data and source code'],
  ['#faq', 'Questions and answers', 'Privacy, points, rewards and more'],
];

/** The You tab: a menu, and the pages behind it. */
export function Profile({ identity, waiting, walletConnected, onWallet, onIdentity, onShowStation, fuel = 'regular', mapStations = [], routeStations = [], onReport = onShowStation, news = [], onNewsSeen = () => {}, children }: Props) {
  const page = useYouPage();
  /** Goes up when a move has changed what this key holds */
  const [version, setVersion] = useState(0);
  const [reporter, setReporter] = useState<ReporterView | 'failed' | null>(null);
  const [standing, setStanding] = useState<PledgerRecord | null>(null);
  const [won, setWon] = useState<ClaimView[] | null>([]);

  useEffect(() => {
    setReporter(null);
    setStanding(null);
    setWon([]);
  }, [identity.pubkey]);
  // Asked again on every page, so that they are up to date without reloading the app.
  useEffect(() => {
    let current = true;
    const { pubkey } = identity;
    getReporter(pubkey).then(({ data }) => { if (current) setReporter(data); }, () => { if (current) setReporter('failed'); });
    getPledger(pubkey).then(({ data }) => { if (current) setStanding(data); }, () => {});
    getClaims({ reporter: pubkey }).then(({ data }) => { if (current) setWon(data); }, () => { if (current) setWon(null); });
    return () => { current = false; };
  }, [identity.pubkey, version, page]);

  const points = reporter === 'failed' ? (
    <p>The server did not answer, so your points cannot be shown.</p>
  ) : (
    <p>
      <strong>{reporter?.points ?? '…'}</strong> points from <strong>{reporter?.accepted ?? '…'}</strong> accepted{' '}
      {reporter?.accepted === 1 ? 'report' : 'reports'}
    </p>
  );
  const unsent = waiting > 0 && <p className="notice">{waiting} waiting to send.</p>;

  if (page === 'how-accounts-work') return <AccountHelp />;
  if (page === 'account') {
    return (
      <Page title="Account">
        <p><Person pubkey={identity.pubkey} /></p>
        <Account identity={identity} onIdentity={onIdentity} />
        <EarlierKeys identity={identity} onMoved={() => setVersion((v) => v + 1)} />
        <p><a href="#you/how-accounts-work">How your account works</a></p>
      </Page>
    );
  }
  if (page === 'history') {
    return (
      <Page title="History">
        {points}
        {unsent}
        <History pubkey={identity.pubkey} won={won} version={version} />
      </Page>
    );
  }
  if (page === 'payment') {
    return (
      <Page title="Payment">
        {children}
        <LightningAddress identity={identity} owed={won?.some((c) => c.status !== 'paid') ?? false} />
        <WalletSettings connected={walletConnected} onChange={onWallet} />
        <MyPledges key={version} identity={identity} onShowStation={onShowStation} />
        <MessagesTo identity={identity} />
        {standing?.verified && <p><Verified /> Your pledges are verified, so they stand out on the map.</p>}
        {standing && !standing.verified && standing.paid + standing.open > 0 && (
          <p className="muted">Pay {VERIFIED_MIN_PEOPLE} different people and your pledges earn a check mark that makes them stand out on the map.</p>
        )}
      </Page>
    );
  }
  if (page === 'watch') {
    return (
      <Page title="Watch lists">
        <WatchLists identity={identity} fuel={fuel} mapStations={mapStations} routeStations={routeStations} walletConnected={walletConnected} onShowStation={onShowStation} onReport={onReport} />
      </Page>
    );
  }
  if (page === 'about') {
    return (
      <Page title={ABOUT}>
        <Feedback />
        <About />
      </Page>
    );
  }
  return (
    <div className="stack you-page">
      {children}
      <RewardArrived key={`reward ${identity.pubkey}`} identity={identity} news={news} onSeen={onNewsSeen} />
      <EarlierKeys identity={identity} onMoved={() => setVersion((v) => v + 1)} />
      <div>
        <h2><Person pubkey={identity.pubkey} /></h2>
        {points}
      </div>
      {unsent}
      <nav aria-label="You">
        <ul className="menu">
          {MENU.map(([address, name, about]) => (
            <li key={address}>
              <a href={address}>
                <span className="row-name">{name}</span>
                <span className="muted">{about}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <Appearance />
      <Leaderboard key={`leaders ${version}`} pubkey={identity.pubkey} />
    </div>
  );
}

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="stack you-page">
      <header className="sheet-header">
        <h2>{title}</h2>
        <a className="back" href="#">Back</a>
      </header>
      {children}
    </div>
  );
}
