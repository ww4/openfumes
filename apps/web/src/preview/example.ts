// Example stations and prices for the preview, for when no place has enough real prices yet. The same Louisville
// stations as the pictures on the splash page, with made-up prices. The preview says that they are examples.
import { isFacility, type Facility } from '@openfumes/protocol';
import type { ActivityView, LonLat, PriceView, StationView } from '@openfumes/scorer/views';
import demo from '../../../../infra/splash/screens/demo.json';

interface DemoStation { id: string; name: string; lat: number; lon: number; regular?: number; minutes?: number; confirmed?: boolean }

const price = (fuel: PriceView['fuel'], mills: number, observedAt: number, status: PriceView['status']): PriceView => ({
  fuel, payment: 'credit', mills, observedAt, status, freshness: 'fresh', evidence: null,
});

/** Every station, with prices from `now` back. Some have sats waiting, and some have room for trucks. */
export function exampleStations(now: number): StationView[] {
  return (demo.map as DemoStation[]).map(({ id, name, lat, lon, regular, minutes = 0, confirmed }, i) => {
    const at = now - minutes * 60;
    const status = confirmed ? 'confirmed' : 'reported';
    const sats = regular === undefined && i % 3 === 0 ? [21, 51, 121, 31][i % 4]! : 0;
    const trucks = i % 9 === 0;
    return {
      id, name, lat, lon, nameSource: 'osm', nameSuggestions: [], nameLinks: [], brand: null, pumps: [],
      estimate: regular === undefined ? { regular: 3189, midgrade: 3639, premium: 3989, diesel: 3789 } : {},
      potSats: sats, verifiedSats: 0, pledgeCount: sats > 0 ? 1 : 0,
      ...(trucks && { facilities: { trucks: true, diesel: true, def: i % 2 === 0, showers: i % 4 === 0 } }),
      prices: regular === undefined ? [] : [
        price('regular', regular, at, status), price('midgrade', regular + 450, at, 'reported'),
        price('premium', regular + 800, at, 'reported'), price('diesel', regular + 600, at, 'reported'),
      ],
    } satisfies StationView;
  });
}

/** The places of the stations with prices, where the preview starts */
export function exampleFocus(now: number): LonLat[] {
  return exampleStations(now).filter((s) => s.prices.length > 0).map((s) => [s.lon, s.lat]);
}

/** Answers to the requests the preview makes, from the example stations */
export function exampleAnswers(now: () => number): (path: string) => unknown {
  return (path) => {
    const url = new URL(path, 'http://example');
    const stations = exampleStations(now());
    if (url.pathname === '/v1/activity') return { days: 7, cells: [] } satisfies ActivityView;
    if (url.pathname === '/v1/bounties') return stations.filter((s) => s.potSats > 0);
    if (url.pathname === '/v1/chargers') return [];
    if (url.pathname !== '/v1/stations') return undefined;
    const [west, south, east, north] = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
    const has = (url.searchParams.get('has') ?? '').split(',').filter(isFacility) as Facility[];
    return stations.filter((s) => s.lon >= west! && s.lon <= east! && s.lat >= south! && s.lat <= north! && has.every((f) => s.facilities?.[f]));
  };
}
