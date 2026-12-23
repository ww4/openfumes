import { countryOf, type Fuel } from '@openfumes/protocol';
import type { LonLat, PaidRewardsView, StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { getPaidRewards } from '../api/client.js';
import { formatAge, formatDistance, formatSats, unixNow } from '../format.js';
import { direction, distanceM } from '../position.js';
import { StationRow } from '../ui/StationRow.js';

const MAX_ROWS = 100;

interface Props {
  /** Null while they load, or 'failed' */
  bounties: StationView[] | 'failed' | null;
  /** The point to measure from, if there is one */
  here: LonLat | null;
  isDevice: boolean;
  fuel: Fuel;
  onSelect: (station: StationView) => void;
  onReport: (station: StationView) => void;
}

/** Stations with sats waiting for a price, nearest first. */
export function BountyList({ bounties, here, isDevice, fuel, onSelect, onReport }: Props) {
  if (bounties === null) return <p role="status">Finding rewards…</p>;
  if (bounties === 'failed') return <p>The server did not answer, so the rewards could not be found.</p>;
  const rows = byDistance(bounties, here).slice(0, MAX_ROWS);
  const total = bounties.reduce((sum, s) => sum + s.potSats + (s.autoSats ?? 0), 0);
  const fromLists = bounties.some((s) => (s.autoSats ?? 0) > 0);
  return (
    <section className="stack" aria-label="Rewards">
      <header className="sheet-header">
        <h2>Rewards {here ? (isDevice ? 'near you' : 'from here') : 'everywhere'}</h2>
      </header>
      {rows.length === 0 ? (
        <p>No rewards are waiting right now. Anyone can pledge sats at a station from its page.</p>
      ) : (
        <p className="muted">
          {bounties.length === 1 ? 'One station has' : `${bounties.length.toLocaleString('en-US')} stations have`} {total.toLocaleString('en-US')} sats waiting
          for the first driver to report a price there. A gold coin means the person who pledged has a record of paying.
          {fromLists && ' A bronze outline is a small reward from a watch list. It rises a little each day until someone reports a price.'}
        </p>
      )}
      <ol className="rows">
        {rows.map(({ station, awayM }) => (
          <StationRow
            key={station.id}
            station={station}
            fuel={fuel}
            place={here && awayM !== null ? `${formatDistance(awayM, countryOf(station))} ${direction(here, [station.lon, station.lat])}` : station.address ?? ''}
            onSelect={onSelect}
            onReport={onReport}
          />
        ))}
      </ol>
      <PaidRewards />
    </section>
  );
}

/** The last few rewards that were paid, so people can see that they are. Nothing until there is one. */
function PaidRewards() {
  const [paid, setPaid] = useState<PaidRewardsView | null>(null);
  useEffect(() => {
    let current = true;
    getPaidRewards().then(({ data }) => { if (current) setPaid(data); }, () => {});
    return () => { current = false; };
  }, []);
  if (!paid || paid.count === 0) return null;
  const now = unixNow();
  return (
    <section className="stack" aria-label="Rewards paid">
      <h3>Rewards paid</h3>
      <p className="muted">
        {paid.count === 1 ? 'One reward' : `${paid.count.toLocaleString('en-US')} rewards`} paid so far, {formatSats(paid.sats)} in all. <a href="#faq/pledges">How rewards work</a>
      </p>
      <ul className="ledger">
        {paid.recent.map((r, i) => (
          <li key={i}>
            <span>
              <strong>{formatSats(r.sats)}</strong> at {r.stationName}
              {r.address && <><br /><span className="row-detail">{r.address}</span></>}
            </span>
            <span className="muted">{formatAge(r.paidAt, now)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function byDistance(stations: StationView[], here: LonLat | null): { station: StationView; awayM: number | null }[] {
  if (!here) return stations.map((station) => ({ station, awayM: null }));
  return stations
    .map((station) => ({ station, awayM: distanceM(here, [station.lon, station.lat]) }))
    .sort((a, b) => a.awayM - b.awayM);
}
