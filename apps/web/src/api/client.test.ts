import { onLoginEnded } from './session.js';
import { ApiError, getRoute, getStations } from './client.js';

const stations = [{ id: 'osm:node/1' }];
const ok = (body: unknown) => async () => Response.json(body);

test('falls back to the last answer when the network fails', async () => {
  vi.stubGlobal('fetch', vi.fn(ok(stations)));
  const fresh = await getStations([-89.91, 38.46, -89.75, 38.62]);
  expect(fresh).toMatchObject({ data: stations, fromCache: false });

  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  // A slightly different view of the same area, as after a small pan
  expect(await getStations([-89.92, 38.47, -89.76, 38.61])).toEqual({ ...fresh, fromCache: true });
  await expect(getStations([-100, 30, -99.9, 30.1])).rejects.toThrow();
});

test('falls back when the server is broken, but not when it refuses the request', async () => {
  vi.stubGlobal('fetch', vi.fn(ok(stations)));
  await getStations([-90, 38, -89, 39]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
  expect((await getStations([-90, 38, -89, 39])).fromCache).toBe(true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'Zoom in' }, { status: 400 })));
  await expect(getStations([-90, 38, -89, 39])).rejects.toEqual(new ApiError(400, 'Zoom in'));
});

test('asks for a box that covers the whole view', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json([]));
  vi.stubGlobal('fetch', fetch);
  await getStations([-89.91, 38.46, -89.75, 38.62]);
  expect(fetch.mock.calls[0]![0]).toBe('/v1/stations?bbox=-90,38.4,-89.7,38.7&countries=US,CA');
});

test('routes are cached by their ends and fuel', async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ stations: [] }));
  vi.stubGlobal('fetch', fetch);
  await getRoute([-89.8, 38.5], [-89.5, 38], 'diesel');
  expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({ from: [-89.8, 38.5], to: [-89.5, 38], fuel: 'diesel' });
  vi.stubGlobal('fetch', async () => { throw new TypeError(); });
  expect((await getRoute([-89.8, 38.5], [-89.5, 38], 'diesel')).fromCache).toBe(true);
  await expect(getRoute([-89.8, 38.5], [-89.5, 38], 'regular')).rejects.toThrow();
});

test('when a login in front of the server has ended, it says so and uses the last answer, until it is let through again', async () => {
  const ended = vi.fn();
  const stop = onLoginEnded(ended);
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(stations));
  vi.stubGlobal('fetch', fetch);
  await getStations([-90, 38, -89, 39]);
  expect(fetch.mock.calls[0]![1]!.headers).toMatchObject({ 'X-Requested-With': 'XMLHttpRequest' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
  expect((await getStations([-90, 38, -89, 39])).fromCache).toBe(true);
  await expect(getStations([-100, 30, -99.9, 30.1])).rejects.not.toBeInstanceOf(ApiError);
  expect(ended).toHaveBeenLastCalledWith(true);
  vi.stubGlobal('fetch', fetch);
  await getStations([-90, 38, -89, 39]);
  expect(ended).toHaveBeenLastCalledWith(false);
  stop();
});

test('the login is checked without waiting for a report, and a server that cannot be reached is not called a login that ended', async () => {
  const { checkLogin } = await import('./session.js');
  const ended = vi.fn();
  const stop = onLoginEnded(ended);
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  await checkLogin();
  expect(ended).toHaveBeenLastCalledWith(true);
  expect(fetch.mock.calls[0]![1]!.headers).toMatchObject({ 'X-Requested-With': 'XMLHttpRequest' });
  vi.stubGlobal('fetch', async () => Response.json({ ok: true }));
  await checkLogin();
  expect(ended).toHaveBeenLastCalledWith(false);
  vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
  await checkLogin();
  expect(ended).toHaveBeenCalledTimes(2);
  const elsewhere = vi.fn();
  vi.stubGlobal('fetch', elsewhere);
  await checkLogin('https://api.example.org');
  expect(elsewhere).not.toHaveBeenCalled();
  stop();
});

test('every request for stations or prices says which countries the app can show', async () => {
  const api = await import('./client.js');
  const fetch = vi.fn(async (_url: string) => Response.json([]));
  vi.stubGlobal('fetch', fetch);
  const box = [-90, 38, -89, 39] as const;
  await Promise.all([
    api.getActivity(), api.getStations([...box]), api.getStations([...box], ['trucks']), api.getRoute([-90, 38], [-89, 38], 'regular'), api.getPledges({ station: 'osm:node/1' }),
    api.getClaims({ pledger: 'a' }), api.getPastReports('a'), api.searchStations('gas', null), api.getTruckQuestions([...box]), api.getBounties(), api.getStationsById(['osm:node/1']),
  ]);
  expect(fetch).toHaveBeenCalledTimes(11);
  for (const [url] of fetch.mock.calls) expect(new URL(url, 'http://x').searchParams.get('countries')).toBe('US,CA');
});
