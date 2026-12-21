import { UNNAMED, type Fuel } from '@openfumes/protocol';
import type { ChargerView, PriceView, RouteStation, StationView } from '@openfumes/scorer/views';
import { bestCost, shortChargePrice, shortCost, strongest } from '../charge/price.js';
import { formatPrice } from '../format.js';
import { bestPrice } from '../prices.js';

/** One place on the map, with everything the map's layers read. */
export interface Mark {
  id: string;
  lat: number;
  lon: number;
  /** Colours the tag by how old the price is, or marks the cheapest on a route */
  state: Exclude<PriceView['freshness'], 'expired'> | 'cheapest' | 'none';
  /** Lower goes first where labels collide */
  order: number;
  name: string;
  break: string;
  coin: 'coin-gold' | 'coin-grey' | 'coin-auto' | 'no-coin';
  pot: string;
  quietPot: string;
  price: string;
  tenths: string;
  /** A truck stop that only a chain's store list has, which nobody has confirmed yet */
  unconfirmed: boolean;
  /** A last line under the name that says so */
  flag: string;
}

const NO_PRICE = '- - -';

export function stationMark(s: StationView | RouteStation, fuel: Fuel): Mark {
  const price = bestPrice(s, fuel);
  const text = price ? formatPrice(price.mills) : '';
  const auto = s.autoSats ?? 0;
  return {
    id: s.id,
    lat: s.lat,
    lon: s.lon,
    state: !price || price.freshness === 'expired' ? 'none' : 'cheapest' in s && s.cheapest && price.freshness === 'fresh' ? 'cheapest' : price.freshness,
    // Cheapest, then stations with a verified pledge, then named ones, then the rest.
    order: price ? price.mills : s.verifiedSats > 0 ? 5e5 : s.name === UNNAMED ? 2e6 : 1e6,
    // The brand is what the sign says. The station's own name is on its sheet.
    name: s.brand ?? s.name,
    // Sats from verified pledgers stand out. Others are shown small, and only where there is nothing better. Rewards from
    // watch lists come last, as a small outline coin, so that real pledges stand out from them.
    break: s.potSats > 0 || auto > 0 ? '\n' : '',
    coin: s.verifiedSats > 0 ? 'coin-gold' : s.potSats > 0 ? 'coin-grey' : auto > 0 ? 'coin-auto' : 'no-coin',
    pot: s.verifiedSats > 0 ? ` ${s.verifiedSats.toLocaleString('en-US')}` : '',
    quietPot: s.verifiedSats === 0 && s.potSats > 0 ? ` ${s.potSats.toLocaleString('en-US')}` : s.potSats === 0 && auto > 0 ? ` ${auto.toLocaleString('en-US')}` : '',
    price: price ? text.slice(0, -1) : NO_PRICE,
    tenths: text.slice(-1),
    unconfirmed: s.unconfirmed === true,
    flag: s.unconfirmed ? '\nUnconfirmed' : '',
  };
}

export function chargerMark(c: ChargerView): Mark {
  const driver = bestCost(c);
  const price = driver ? shortCost(driver.cost) : c.price && shortChargePrice(c.price);
  const { kw, fast } = strongest(c);
  return {
    id: c.id,
    lat: c.lat,
    lon: c.lon,
    state: driver && driver.freshness !== 'expired' ? driver.freshness : price ? 'fresh' : 'none',
    // The most powerful first: on the road, that decides where to stop.
    order: 1e6 - (kw ?? 0) * 100 - (fast ? 1e5 : 0) - (price ? 1 : 0),
    name: c.network ?? c.name,
    break: kw === null ? '' : `\n${Math.round(kw)} kW`,
    coin: 'no-coin',
    pot: '',
    quietPot: '',
    price: price ?? NO_PRICE,
    tenths: '',
    unconfirmed: false,
    flag: '',
  };
}
