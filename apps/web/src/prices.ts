import type { Fuel } from '@openfumes/protocol';
import type { PriceView, StationView } from '@openfumes/scorer/views';

/** The price to show for a fuel: credit, or cash when that is all there is. Expired prices do not count. */
export function bestPrice(station: StationView, fuel: Fuel): PriceView | undefined {
  const current = station.prices.filter((p) => p.fuel === fuel && p.freshness !== 'expired');
  return current.find((p) => p.payment === 'credit') ?? current[0];
}
