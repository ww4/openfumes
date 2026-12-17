import type { PledgerRecord, PledgeView, StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { getPledges } from '../api/client.js';
import { fuelWord } from '../format.js';
import { Person } from '../ui/Person.js';
import { Reward } from '../ui/Reward.js';
import { Verified } from '../ui/Verified.js';

/** What a pledger has done so far, in words. A pledge is only a promise, so this sits beside every one. */
export function describeRecord({ paid, lapsed }: PledgerRecord): string {
  if (paid === 0 && lapsed === 0) return 'New, has not paid anyone yet';
  return `Paid ${paid} of ${paid + lapsed}`;
}

/** The sats pledged at a station, and who pledged them. */
export function PotDetails({ station }: { station: StationView }) {
  const [pledges, setPledges] = useState<PledgeView[]>([]);
  useEffect(() => {
    let current = true;
    setPledges([]);
    if (station.pledgeCount > 0) {
      getPledges({ station: station.id }).then(({ data }) => { if (current) setPledges(data); }, () => {});
    }
    return () => { current = false; };
  }, [station.id, station.pledgeCount, station.potSats]);

  const auto = station.autoSats ?? 0;
  const fromLists = auto > 0 && (
    <p className="pot-total">
      <Reward sats={auto} verified={false} auto />
      <span>from watch lists, for any fuel. It rises a little each day until someone reports a price.</span>
    </p>
  );
  if (station.pledgeCount === 0) return fromLists ? <div className="pot">{fromLists}</div> : null;
  const unverified = station.potSats - station.verifiedSats;
  // With one pledger, the total and their pledge are the same thing, so say it once.
  const only = station.pledgeCount === 1 && pledges.length === 1 ? pledges[0]! : null;
  if (only) {
    return (
      <div className="pot">
        <p className="pot-total">
          <Reward sats={only.sats} verified={only.record.verified} />
          <span>for reporting {only.fuel ? `the ${fuelWord(only.fuel)}` : 'a'} price</span>
        </p>
        <ul>
          <li>
            <Person pubkey={only.pubkey}>{only.record.verified && <Verified />}</Person>
            <span className="muted">{describeRecord(only.record)}</span>
          </li>
        </ul>
      </div>
    );
  }
  return (
    <div className="pot">
      {fromLists}
      <p className="pot-total">
        {station.verifiedSats > 0 && <Reward sats={station.verifiedSats} verified />}
        {unverified > 0 && <Reward sats={unverified} verified={false} />}
        <span>for reporting a price, pledged by {station.pledgeCount === 1 ? '1 person' : `${station.pledgeCount} people`}</span>
      </p>
      <ul>
        {pledges.map((p) => (
          <li key={p.id}>
            <Person pubkey={p.pubkey}>{p.record.verified && <Verified />}</Person>
            <span><Reward sats={p.sats} verified={p.record.verified} /> for {p.fuel ? fuelWord(p.fuel) : 'any fuel'}</span>
            <span className="muted">{describeRecord(p.record)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
