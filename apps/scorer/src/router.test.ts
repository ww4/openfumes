import { orsRouter, osrmRouter, rememberRoutes, RouteNotFound, RouterBusy, type Route } from './router.js';
import type { LonLat } from './views.js';

const from: LonLat = [-89.8419, 38.5267];
const to: LonLat = [-89.5037, 38.0406];
const line: LonLat[] = [[-90, 38.5], [-89, 38.5]];

describe('osrmRouter', () => {
  test('asks an OSRM server and maps the first route', async () => {
    const urls: string[] = [];
    const router = osrmRouter('https://router.example', async (url) => {
      urls.push(String(url));
      return Response.json({ code: 'Ok', routes: [{ distance: 85902.4, duration: 3989.7, geometry: { coordinates: line } }] });
    });
    expect(await router.find(from, to)).toEqual({ distanceM: 85902.4, durationS: 3989.7, line });
    expect(urls).toEqual(['https://router.example/route/v1/driving/-89.8419,38.5267;-89.5037,38.0406?overview=full&geometries=geojson']);
  });

  test('tells a missing route from a broken server', async () => {
    const answer = (res: () => Response) => osrmRouter('https://r.example', async () => res()).find(from, to);
    await expect(answer(() => Response.json({ code: 'NoRoute' }, { status: 400 }))).rejects.toThrow(RouteNotFound);
    await expect(answer(() => new Response('<html>', { status: 502 }))).rejects.toThrow('502');
  });
});

describe('orsRouter', () => {
  const answer = (body: object, status = 200) => {
    const fetchFn = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(body, { status }));
    return { fetchFn, route: orsRouter('https://ors.example', 'key', fetchFn as unknown as typeof fetch).find(from, to) };
  };

  test('asks with the key in a header, and maps the answer', async () => {
    const { fetchFn, route } = answer({ features: [{ geometry: { coordinates: [[-90, 38.5, 210], [-89, 38.5]] }, properties: { summary: { distance: 85902.4, duration: 3989.7 } } }] });
    expect(await route).toEqual({ distanceM: 85902.4, durationS: 3989.7, line });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://ors.example/v2/directions/driving-car/geojson');
    expect(init!.headers).toMatchObject({ authorization: 'key' });
    expect(JSON.parse(init!.body as string)).toMatchObject({ coordinates: [from, to] });
  });

  test.each<[string, object, number, unknown]>([
    ['no road near a point', { error: { code: 2010, message: 'Could not find routable point' } }, 404, RouteNotFound],
    ['no way between them', { error: { code: 2009 } }, 404, RouteNotFound],
    ['a trip that is too long', { error: { code: 2004 } }, 400, RouteNotFound],
    ['too many requests this minute', { error: 'Rate limit exceeded' }, 429, RouterBusy],
    ['the day is used up', { error: 'Quota exceeded' }, 403, RouterBusy],
    ['a wrong key', { error: 'Access to this API has been disallowed' }, 403, /403 Access/],
    ['an answer without a route', {}, 200, /200/],
  ])('%s', async (_name, body, status, expected) => {
    await expect(answer(body, status).route).rejects.toThrow(expected as RegExp);
  });
});

describe('rememberRoutes', () => {
  function setup(maxPoints?: number) {
    let time = 0;
    const find = vi.fn(async (a: LonLat): Promise<Route> => ({ distanceM: a[0], durationS: 1, line }));
    return { find, router: rememberRoutes({ credit: 'me', find }, () => time, maxPoints), setTime: (t: number) => { time = t; } };
  }

  test('asks once for nearly the same trip, also while the first answer is on its way', async () => {
    const { find, router } = setup();
    await Promise.all([router.find(from, to), router.find([from[0] + 0.0002, from[1]], to)]);
    await router.find(from, to);
    expect(find).toHaveBeenCalledOnce();
    await router.find(to, from);
    expect(find).toHaveBeenCalledTimes(2);
    expect(router.credit).toBe('me');
  });

  test('asks again after a day, and after a failure', async () => {
    const { find, router, setTime } = setup();
    find.mockRejectedValueOnce(new Error('down'));
    await expect(router.find(from, to)).rejects.toThrow('down');
    await router.find(from, to);
    setTime(86_400);
    await router.find(from, to);
    expect(find).toHaveBeenCalledTimes(3);
  });

  test('forgets the trip asked for longest ago when there are too many points', async () => {
    const { find, router } = setup(4); // two routes of two points
    const trip = (n: number) => router.find([n, 0], to);
    await trip(1);
    await trip(2);
    await trip(1);
    await trip(3); // drops 2
    await trip(1);
    expect(find).toHaveBeenCalledTimes(3);
    await trip(2);
    expect(find).toHaveBeenCalledTimes(4);
  });
});
