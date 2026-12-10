import type { LonLat } from './views.js';

export interface Route {
  distanceM: number;
  durationS: number;
  line: LonLat[];
}

/** The router works but has no route between the two points. */
export class RouteNotFound extends Error {}
/** The route planner has answered as many requests as it allows for now. */
export class RouterBusy extends Error {}

/** Finds a driving route. */
export interface Router {
  find: (from: LonLat, to: LonLat) => Promise<Route>;
  /** Who to name beside its routes, if they ask for that */
  credit: string | null;
}

const TIMEOUT_MS = 15_000;

/** Any OSRM-compatible server. */
export function osrmRouter(url: string, fetchFn: typeof fetch = fetch): Router {
  return {
    credit: null,
    async find(from, to) {
      const res = await fetchFn(`${url}/route/v1/driving/${from.join(',')};${to.join(',')}?overview=full&geometries=geojson`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        routes?: { distance: number; duration: number; geometry: { coordinates: LonLat[] } }[];
      };
      if (body.code === 'NoRoute' || body.code === 'NoSegment') throw new RouteNotFound(body.code);
      const route = body.routes?.[0];
      if (!res.ok || !route) throw new Error(`Router answered ${res.status} ${body.code ?? ''}`);
      return { distanceM: route.distance, durationS: route.duration, line: route.geometry.coordinates };
    },
  };
}

/** How far a starting point may be from a road. A map's own default is 350 m, too little in open country. */
const SNAP_M = 5000;
/** Too long a trip, no way between the points, and no road near a point. From openrouteservice's RoutingErrorCodes. */
const ORS_NOT_FOUND = new Set([2004, 2009, 2010]);

/** openrouteservice, which is free for a limited number of routes a day. https://openrouteservice.org */
export function orsRouter(url: string, apiKey: string, fetchFn: typeof fetch = fetch): Router {
  return {
    credit: '© openrouteservice.org by HeiGIT',
    async find(from, to) {
      const res = await fetchFn(`${url}/v2/directions/driving-car/geojson`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: apiKey },
        body: JSON.stringify({ coordinates: [from, to], radiuses: [SNAP_M, SNAP_M], instructions: false }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { code?: number; message?: string } | string;
        features?: { geometry: { coordinates: number[][] }; properties: { summary: { distance?: number; duration?: number } } }[];
      };
      const error = typeof body.error === 'object' ? body.error : { message: body.error };
      if (error.code !== undefined && ORS_NOT_FOUND.has(error.code)) throw new RouteNotFound(error.message);
      if (res.status === 429 || (res.status === 403 && /quota/i.test(error.message ?? ''))) throw new RouterBusy(error.message);
      const feature = body.features?.[0];
      if (!res.ok || !feature) throw new Error(`openrouteservice answered ${res.status} ${error.message ?? ''}`);
      // It leaves both out when the trip has no length.
      const { distance = 0, duration = 0 } = feature.properties.summary;
      return { distanceM: distance, durationS: duration, line: feature.geometry.coordinates.map(([lon, lat]) => [lon!, lat!]) };
    },
  };
}

const REMEMBER_S = 86_400;
/** Points on all remembered routes together. A route across the country has tens of thousands. */
const MAX_POINTS = 500_000;

/**
 * Answer the same trip again without asking. Trips count as the same when both ends are within about 100 m, so looking
 * at another fuel, or asking again from the same car park, costs nothing.
 */
export function rememberRoutes(router: Router, now: () => number, maxPoints = MAX_POINTS): Router {
  const known = new Map<string, { route: Promise<Route>; at: number; points: number }>();
  const round = ([lon, lat]: LonLat): LonLat => [Math.round(lon * 1000) / 1000, Math.round(lat * 1000) / 1000];
  const trim = () => {
    let total = 0;
    for (const { points } of known.values()) total += points;
    for (const [key, { points }] of known) {
      if (total <= maxPoints) return;
      known.delete(key);
      total -= points;
    }
  };
  return {
    credit: router.credit,
    find(from, to) {
      const [a, b] = [round(from), round(to)];
      const key = `${a.join()} ${b.join()}`;
      const saved = known.get(key);
      known.delete(key); // and back in at the end, so the routes asked for longest ago go first
      if (saved && now() - saved.at < REMEMBER_S) {
        known.set(key, saved);
        return saved.route;
      }
      const entry = { route: router.find(a, b), at: now(), points: 0 };
      known.set(key, entry);
      entry.route.then(
        (route) => {
          entry.points = route.line.length;
          trim();
        },
        () => { if (known.get(key) === entry) known.delete(key); },
      );
      return entry.route;
    },
  };
}
