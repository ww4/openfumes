import { countryPricedIn, FUEL_NAMES } from '@openfumes/protocol';
import { THROTTLE_S, type Rejection } from '@openfumes/scoring';
import type { ClaimView, PastReport } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { getPastReports } from '../api/client.js';
import { costLabel } from '../charge/price.js';
import { formatAge, formatSats, unixNow } from '../format.js';
import { Price } from '../ui/Price.js';

const REWARD: Record<ClaimView['status'], string> = { paid: 'Paid', unpaid: 'Waiting for the pledger to pay', lapsed: 'Not paid after 14 days' };

const NOT_COUNTED: Record<Rejection, string> = {
  unknown_station: 'the station is not on our list',
  wrong_units: 'it was not in the currency and unit used there',
  future: 'its time was in the future',
  too_old: 'it was more than a day old',
  out_of_band: 'it was far from the usual price there',
  throttled: `you had reported it less than ${THROTTLE_S / 60} minutes before`,
  pass_used: 'its pass was used before',
};

/** What a person last reported, and the rewards that brought them. `won` is null when it could not be loaded. */
export function History({ pubkey, won, version }: { pubkey: string; won: ClaimView[] | null; version: number }) {
  const [reports, setReports] = useState<PastReport[] | 'loading' | 'failed'>('loading');
  useEffect(() => {
    let current = true;
    setReports('loading');
    getPastReports(pubkey).then(({ data }) => { if (current) setReports(data); }, () => { if (current) setReports('failed'); });
    return () => { current = false; };
  }, [pubkey, version]);

  const now = unixNow();
  const collected = (won ?? []).filter((c) => c.status === 'paid').reduce((sum, c) => sum + c.sats, 0);
  return (
    <>
      <h3>Rewards</h3>
      {won === null && <p>The server did not answer, so your rewards cannot be shown.</p>}
      {won?.length === 0 && <p className="muted">No rewards yet. Some stations on the map have one for reporting a price. <a href="#faq/pledges">How rewards work</a></p>}
      {won && won.length > 0 && (
        <>
          <p><strong>{formatSats(collected)}</strong> collected</p>
          <ul className="ledger">
            {won.map((c) => (
              <li key={c.id}>
                <span><strong>{formatSats(c.sats)}</strong> at {c.stationName}</span>
                <span className="muted">{REWARD[c.status]}, won {formatAge(c.createdAt, now)}</span>
              </li>
            ))}
          </ul>
          {won.some((c) => c.status !== 'paid') && <p><a href="#faq/rewards">Why am I not paid yet?</a></p>}
        </>
      )}

      <h3>Prices you reported</h3>
      {reports === 'loading' && <p className="muted">Loading…</p>}
      {reports === 'failed' && <p>The server did not answer, so your reports cannot be shown.</p>}
      {Array.isArray(reports) && reports.length === 0 && <p className="muted">Nothing yet. Prices you report are listed here.</p>}
      {Array.isArray(reports) && reports.length > 0 && (
        <ul className="past">
          {reports.map((r) => (
            <li key={r.id}>
              <span className="row-name">{r.place}</span>
              <span className="muted">{formatAge(r.observedAt, now)}</span>
              <ul>
                {r.prices.map((p) => (
                  <li key={`${p.fuel} ${p.payment}`}>
                    {FUEL_NAMES[p.fuel]}{p.payment === 'cash' && ', cash'} <Price mills={p.mills} country={countryPricedIn(r) ?? 'US'} />
                    {p.rejected && <span className="muted"> Not counted, because {NOT_COUNTED[p.rejected]}.</span>}
                  </li>
                ))}
                {r.charge && <li>{r.charge.speed === 'fast' ? 'Fast' : 'Slow'} charging <span className="price">{costLabel(r.charge.cost)}</span></li>}
              </ul>
              <span>{r.points} {r.points === 1 ? 'point' : 'points'}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Anonymous reports are not listed, because nothing connects them to your account. <a href="#faq/points">How points work</a></p>
    </>
  );
}
