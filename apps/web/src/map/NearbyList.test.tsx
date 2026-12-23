import type { StationView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { unixNow } from '../format.js';
import { NearbyList } from './NearbyList.js';

const station = (n: number, lat: number, mills?: number): StationView => ({
  id: `osm:node/${n}`, name: `Stop ${n}`, brand: null, lat, lon: -89.8, estimate: { regular: 3000 }, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
  prices: mills ? [{ fuel: 'regular', payment: 'credit', mills, observedAt: unixNow() - 7200, status: 'reported', freshness: 'fresh', evidence: null }] : [],
});
const stations = [station(1, 38.6, 2899), station(2, 38.51), station(3, 38.45, 3099), station(4, 38.53)];

function show(trucks = false, fuel: 'regular' | 'diesel' | 'def' = 'regular') {
  const onTrucks = vi.fn();
  const onReport = vi.fn();
  const onSelect = vi.fn();
  render(<NearbyList here={[-89.8, 38.5]} isDevice fuel={fuel} trucks={trucks} onTrucks={onTrucks} version={0} onSelect={onSelect} onReport={onReport} />);
  return { onReport, onSelect, onTrucks, user: userEvent.setup() };
}
const names = () => screen.getAllByRole('listitem').map((li) => /Stop \d/.exec(li.textContent ?? '')?.[0]);

test('lists the nearest first, with distance, direction and price', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(stations)));
  show();
  await screen.findByText('Regular near you');
  expect(names()).toEqual(['Stop 2', 'Stop 4', 'Stop 3', 'Stop 1']);
  expect(screen.getByText('6.9 mi north')).toBeTruthy();
  expect(screen.getByText('$2.899')).toBeTruthy();
  expect(screen.getAllByText('2 hr ago')).toHaveLength(2);
});

test('by price, stations without one come last', async () => {
  vi.stubGlobal('fetch', async () => Response.json(stations));
  const { user } = show();
  await user.selectOptions(await screen.findByLabelText('Sort by'), 'price');
  expect(names()).toEqual(['Stop 1', 'Stop 3', 'Stop 2', 'Stop 4']);
});

test('a station without a price offers to report one', async () => {
  vi.stubGlobal('fetch', async () => Response.json(stations));
  const { user, onReport, onSelect } = show();
  await user.click((await screen.findAllByRole('button', { name: 'Report price' }))[0]!);
  expect(onReport).toHaveBeenCalledWith(stations[1]);
  expect(onSelect).not.toHaveBeenCalled();
});

test('looks further out where there are few stations', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json(stations));
  vi.stubGlobal('fetch', fetch);
  show();
  await screen.findByText('Regular near you');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/v1/stations?bbox=-89.9,38.4,-89.7,38.6&countries=US,CA', '/v1/stations?bbox=-90.2,38.1,-89.4,38.9&countries=US,CA']);
});

test('in truck mode it asks only for truck stops', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json([]));
  vi.stubGlobal('fetch', fetch);
  show(true, 'diesel');
  await screen.findByText('No truck stops found within about 25 miles.');
  expect(fetch.mock.calls.every(([url]) => String(url).endsWith('&has=trucks'))).toBe(true);
  expect(screen.queryByRole('button', { name: 'Show truck stops only' })).toBeNull();
});

test.each(['diesel', 'def'] as const)('with %s chosen it offers truck mode', async (fuel) => {
  vi.stubGlobal('fetch', async () => Response.json(stations));
  const { user, onTrucks } = show(false, fuel);
  await user.click(await screen.findByRole('button', { name: 'Show truck stops only' }));
  expect(onTrucks).toHaveBeenCalled();
});

test('with gasoline chosen it does not offer truck mode', async () => {
  vi.stubGlobal('fetch', async () => Response.json(stations));
  show();
  await screen.findByText('Regular near you');
  expect(screen.queryByRole('button', { name: 'Show truck stops only' })).toBeNull();
});

test('without a recent exchange rate, prices across the border are listed after those in the nearest station\'s country', async () => {
  const canadian = (n: number, lat: number, mills?: number): StationView => ({ ...station(n, lat, mills), country: 'CA', currency: 'CAD', unit: 'l', estimate: {} });
  const both = [station(1, 38.6, 2899), station(2, 38.51), station(3, 38.45, 3099), canadian(4, 38.55, 1649), canadian(5, 38.56, 1599), canadian(6, 38.57)];
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.startsWith('/v1/exchange-rate') ? { rate: null } : both));
  const { user } = show();
  expect(await screen.findByText('5.6 km north')).toBeTruthy();
  expect(screen.queryByText(/no recent exchange rate/)).toBeNull();
  await user.selectOptions(screen.getByLabelText('Sort by'), 'price');
  expect(names()).toEqual(['Stop 1', 'Stop 3', 'Stop 5', 'Stop 4', 'Stop 2', 'Stop 6']);
  expect(screen.getByText(/no recent exchange rate/)).toBeTruthy();
  expect(screen.getByText('159.9 cents a litre')).toBeTruthy();
});

test('with one, they are ranked together, and those across the border are also said in the units here', async () => {
  const canadian = (n: number, lat: number, mills: number): StationView => ({ ...station(n, lat, mills), country: 'CA', currency: 'CAD', unit: 'l', estimate: {} });
  const rate = { usdCad: 1.4, date: new Date().toISOString().slice(0, 10) };
  const fetch = vi.fn(async (url: string) => Response.json(url.startsWith('/v1/exchange-rate') ? { rate } : [station(1, 38.51, 2899), station(2, 38.52, 3099), canadian(3, 38.55, 1099), canadian(4, 38.56, 999)]));
  vi.stubGlobal('fetch', fetch);
  const { user } = show();
  expect(await screen.findByText(/Bank of Canada's exchange rate/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('Sort by'), 'price');
  expect(names()).toEqual(['Stop 4', 'Stop 1', 'Stop 3', 'Stop 2']);
  expect(screen.getByText('about US $2.70 a gallon')).toBeTruthy();
  expect(screen.queryByText(/Canadian$/)).toBeNull();
});

test('with stations of one country, no rate is asked for', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json(stations));
  vi.stubGlobal('fetch', fetch);
  show();
  await screen.findByText('Regular near you');
  expect(fetch.mock.calls.some(([url]) => url.includes('exchange'))).toBe(false);
});
