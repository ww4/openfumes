import type { RouteStation, RouteView as RouteResult } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouteView } from './RouteView.js';

const NOW = Math.floor(Date.now() / 1000);
const place = { features: [{ geometry: { coordinates: [-89.8, 38.5] }, properties: { name: 'Springfield', state: 'Illinois' } }] };
const stop = (n: number, over: Partial<RouteStation> = {}): RouteStation => ({
  id: `osm:node/${n}`, name: `Stop ${n}`, brand: null, lat: 38.5, lon: -89.8, prices: [], estimate: { regular: 2951 }, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
  alongM: n * 16093.44, offsetM: 10, cheapest: false, ...over,
});
const priced = (mills: number) => ({
  prices: [{ fuel: 'regular' as const, payment: 'credit' as const, mills, observedAt: NOW - 7200, status: 'reported' as const, freshness: 'fresh' as const, evidence: null }],
  estimate: {},
});
const result = (stations: RouteStation[]): RouteResult => ({ distanceM: 85902, durationS: 3989, line: [[-89.8, 38.5], [-89.5, 38]], credit: null, stations });

/** Answers place searches and route requests. */
function server(route: () => Response | Promise<Response>, geocode: () => Response = () => Response.json(place)) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/v1/route') ? route() : geocode())));
}
const view = (props: Partial<Parameters<typeof RouteView>[0]> = {}) => (
  <RouteView fuel="regular" trucks={false} charging={null} onFilter={() => {}} onSelect={() => {}} onSelectCharger={() => {}} onReport={() => {}} onResult={() => {}} onShowPlace={() => {}} {...props} />
);
async function search(props: Parameters<typeof view>[0] = {}) {
  const user = userEvent.setup();
  render(view(props));
  await user.type(screen.getByLabelText('From'), 'Springfield');
  await user.type(screen.getByLabelText('To'), 'Lexington');
  await user.click(screen.getByRole('button', { name: 'Find gas' }));
  return user;
}

test('lists stations in driving order and labels the cheapest once', async () => {
  server(() => Response.json(result([stop(1, priced(2999)), stop(2, { ...priced(2899), cheapest: true }), stop(3)])));
  await search();
  expect(await screen.findAllByText('Cheapest on route')).toHaveLength(1);
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    expect.stringMatching(/Stop 1.*10 mi/), expect.stringMatching(/Stop 2.*20 mi/), expect.stringMatching(/Stop 3.*30 mi/),
  ]);
  expect(screen.getByText('$2.899')).toBeTruthy();
  expect(screen.getAllByText(/2 hr ago/)).toHaveLength(2);
  expect(screen.getAllByRole('button', { name: 'Report price' })).toHaveLength(1);
  expect(screen.queryByText(/2\.95/)).toBeNull();
});

test('shows which places the search settled on', async () => {
  server(() => Response.json(result([])));
  await search();
  await screen.findByText(/No stations/);
  expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('Springfield, Illinois');
});

test('can hide stations without reports', async () => {
  server(() => Response.json(result([stop(1, priced(2999)), stop(2)])));
  const user = await search();
  await user.click(await screen.findByRole('checkbox', { name: 'Only stations with reports' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('says when a route has no stations', async () => {
  server(() => Response.json(result([])));
  await search();
  expect(await screen.findByText('No stations within 1.2 miles of this route.')).toBeTruthy();
});

test('says when the prices are saved ones', async () => {
  server(() => Response.json(result([stop(1)])));
  const user = await search();
  await screen.findByText(/Stop 1/);
  server(() => { throw new TypeError('offline'); });
  await user.click(screen.getByRole('button', { name: 'Find gas' }));
  expect(await screen.findByText(/^Showing saved prices from just now/)).toBeTruthy();
});

test('says when a place cannot be found', async () => {
  server(() => Response.json(result([])), () => Response.json({ features: [] }));
  await search();
  expect(await screen.findByText('Could not find that place.')).toBeTruthy();
});

test('a failing place search gives the same message', async () => {
  server(() => Response.json(result([])), () => new Response('', { status: 500 }));
  await search();
  expect(await screen.findByText('Could not find that place.')).toBeTruthy();
});

test('passes on the reason when there is no route', async () => {
  server(() => Response.json({ message: 'No route between those places' }, { status: 404 }));
  await search();
  expect(await screen.findByText('No route between those places')).toBeTruthy();
});

test('a second search works where scrolling returns a promise, as in newer browsers', async () => {
  Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as unknown as Element['scrollIntoView'];
  try {
    server(() => Response.json(result([stop(1)])));
    const user = await search();
    await screen.findByText('Stop 1');
    server(() => Response.json(result([stop(2)])));
    await user.click(screen.getByRole('button', { name: 'Find gas' }));
    expect(await screen.findByText('Stop 2')).toBeTruthy();
  } finally {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  }
});

test('switching to electric finds the chargers on the same route', async () => {
  const charger = {
    id: 'afdc:1', name: 'City Garage', network: 'Tesla', address: '', lat: 38.5, lon: -89.8, hours: null, customersOnly: false, teslaOnly: false,
    ports: [{ plug: 'nacs', kw: 250, fast: true, count: 8 }], price: null, reported: [], alongM: 16093.44, offsetM: 10,
  };
  const { stations: _, ...base } = result([]);
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!url.includes('/v1/route')) return Response.json(place);
    asked.push(`${url} ${init?.body as string}`);
    return Response.json(url.includes('/chargers') ? { ...base, chargers: [charger], cut: false } : result([stop(1)]));
  });
  const user = userEvent.setup();
  const { rerender } = render(view());
  await user.type(screen.getByLabelText('From'), 'Springfield');
  await user.type(screen.getByLabelText('To'), 'Lexington');
  await user.click(screen.getByRole('button', { name: 'Find gas' }));
  expect(await screen.findByText('Stop 1')).toBeTruthy();
  rerender(view({ charging: { plug: 'nacs', fast: true } }));
  expect(await screen.findByText('City Garage')).toBeTruthy();
  expect(screen.queryByText('Stop 1')).toBeNull();
  expect(screen.getByRole('listitem').textContent).toContain('10 mi along');
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain('"fast":true,"plug":"nacs"');
});

test('names the route planner when it asks for that', async () => {
  server(() => Response.json({ ...result([]), credit: '© planner.example' }));
  await search();
  expect(await screen.findByText('Route: © planner.example')).toBeTruthy();
});

test('for trucks, asks only for stations they can use and says the route is planned for cars', async () => {
  server(() => Response.json(result([stop(1)])));
  await search({ trucks: true });
  expect(await screen.findByText(/does not avoid low bridges/)).toBeTruthy();
  const [, init] = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes('/v1/route'))!;
  expect(JSON.parse(String(init!.body))).toMatchObject({ has: ['trucks'] });
});

test('with only a To, goes there on the map instead of asking for a start', async () => {
  server(() => Response.json(result([])));
  const onShowPlace = vi.fn();
  const user = userEvent.setup();
  render(view({ onShowPlace }));
  await user.type(screen.getByLabelText('To'), 'Springfield');
  await user.click(screen.getByRole('button', { name: 'Find gas' }));
  await vi.waitFor(() => expect(onShowPlace).toHaveBeenCalledWith(expect.objectContaining({ label: 'Springfield, Illinois', at: [-89.8, 38.5] })));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/v1/route'))).toBe(false);
});

test('without an exchange rate, a route across the border names the cheapest in each country, with distances as on the signs there', async () => {
  server(() => Response.json(result([stop(1, { ...priced(2899), cheapest: true }), stop(2, { ...priced(1599), cheapest: true, country: 'CA' })])));
  await search();
  expect(await screen.findByText('Cheapest on route in the United States')).toBeTruthy();
  expect(screen.getByText('Cheapest on route in Canada')).toBeTruthy();
  expect(screen.getByText('32 km along')).toBeTruthy();
  expect(screen.getByText('10 mi along')).toBeTruthy();
});

test('with one, a route across the border has one cheapest, and prices there are also said in the units of the start', async () => {
  const rate = { usdCad: 1.4, date: new Date().toISOString().slice(0, 10) };
  const stops = [stop(1, priced(2899)), stop(2, { ...priced(999), cheapest: true, country: 'CA' })];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(String(url).includes('/v1/exchange-rate') ? { rate } : String(url).includes('/v1/route') ? result(stops) : place)));
  await search();
  expect(await screen.findByText('Cheapest on route')).toBeTruthy();
  expect(await screen.findByText('about US $2.70 a gallon')).toBeTruthy();
  expect(screen.getByText(/Bank of Canada/)).toBeTruthy();
});

test('stations with an official price count as having one', async () => {
  const official = { source: "Régie de l'énergie", date: '2020-01-01', observedAt: NOW - 7200, freshness: 'fresh' as const, prices: [{ fuel: 'regular' as const, mills: 1419 }] };
  server(() => Response.json(result([stop(1, { country: 'CA', official }), stop(2, { country: 'CA' })])));
  const user = await search();
  await user.click(await screen.findByRole('checkbox', { name: 'Only stations with prices' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText('Official, 7:00 AM on January 1')).toBeTruthy();
});
