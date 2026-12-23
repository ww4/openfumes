import type { Fuel } from '@openfumes/protocol';
import { newerPrices } from '@openfumes/scoring';
import type { PriceView, StationView } from '@openfumes/scorer/views';

/** A price to show, from a driver, or from a government when `official` says whose it is and of which day */
export interface ShownPrice extends PriceView {
  official?: { source: string; date: string };
}

/** What a station charges as far as anyone knows: for each fuel the newer of a driver's price and the official one */
export function shownPrices({ prices, official }: Pick<StationView, 'prices' | 'official'>): ShownPrice[] {
  if (!official) return prices;
  const { source, date, observedAt, freshness } = official;
  const posted = official.prices.map(({ fuel, mills }): ShownPrice => ({
    fuel, mills, payment: 'credit', observedAt, freshness, status: 'reported', evidence: null, official: { source, date },
  }));
  return newerPrices<ShownPrice, ShownPrice>(prices, posted);
}

/** The price to show for a fuel: credit, or cash when that is all there is. Expired prices do not count. */
export function bestPrice(station: StationView, fuel: Fuel): ShownPrice | undefined {
  const current = shownPrices(station).filter((p) => p.fuel === fuel && p.freshness !== 'expired');
  return current.find((p) => p.payment === 'credit') ?? current[0];
}

const quebecDate = (at: number) => new Date(at * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });

/** When official prices are of, such as `7:00 this morning`. They are all of 7 o'clock in Quebec. */
export function officialTime(date: string, now: number): string {
  if (date === quebecDate(now)) return '7:00 this morning';
  if (date === quebecDate(now - 86_400)) return '7:00 yesterday morning';
  return `7:00 AM on ${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}`;
}
