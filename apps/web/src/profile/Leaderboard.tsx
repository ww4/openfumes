import type { LeaderView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { getLeaders } from '../api/client.js';
import { Person } from '../ui/Person.js';

const SHOWN = 10;

/** The people with the most points. Someone further down also sees their own place. */
export function Leaderboard({ pubkey }: { pubkey: string }) {
  const [leaders, setLeaders] = useState<LeaderView[]>([]);
  useEffect(() => {
    let current = true;
    getLeaders().then(({ data }) => { if (current) setLeaders(data.filter((l) => l.points > 0)); }, () => {});
    return () => { current = false; };
  }, [pubkey]);

  if (leaders.length === 0) return null;
  const mine = leaders.findIndex((l) => l.pubkey === pubkey);
  const rows = leaders.map((leader, i) => ({ ...leader, place: i + 1 })).filter((_, i) => i < SHOWN || i === mine);
  return (
    <>
      <h2>Top reporters</h2>
      <ol className="leaders">
        {rows.map((row) => (
          <li key={row.pubkey} aria-current={row.pubkey === pubkey ? 'true' : undefined}>
            <span className="place">{row.place}</span>
            <span><Person pubkey={row.pubkey} />{row.pubkey === pubkey && ' (you)'}</span>
            <span className="points">{row.points.toLocaleString('en-US')}<span className="visually-hidden"> points</span></span>
          </li>
        ))}
      </ol>
    </>
  );
}
