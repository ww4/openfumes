import { MessageTo, MessageToRefused } from './messageTo.js';
import { Readable } from 'node:stream';
import cors from '@fastify/cors';
import { convertMills, COUNTRIES, countryOf, countryPricedIn, FACILITIES, FUELS, isCountry, isFacility, unitsIn, isPlug, isStationId, PLUGS, UNNAMED, type Charger, type ChargerId, type Country, type ExchangeRate, type Plug, type Facilities, type Facility, type Fuel, type StationId } from '@openfumes/protocol';
import { chargeFreshness, freshness, isWarned, newerPrices, PASSES_PER_PERIOD, rulesAt, type ReferenceLookup, type Station } from '@openfumes/scoring';
import type { Event } from 'nostr-tools/pure';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Db } from './db.js';
import type { RateBook } from './exchange.js';
import { pastReports } from './history.js';
import type { Scorer } from './ingest.js';
import type { Mirror } from './mirror.js';
import { PassRefused } from './passes.js';
import type { NameLookup } from './people.js';
import { activity } from './activity.js';
import { corridorBox, stationsAlongRoute } from './route.js';
import { RouteNotFound, RouterBusy, type Route, type Router } from './router.js';
import { StationIndex, type Bbox } from './stationIndex.js';
import { StationSearch } from './search.js';
import { OFFICIAL_SOURCE, type OfficialBook } from './official.js';
import { Access, AccessRefused, type AccessAsk } from './access.js';
import type { TruckQuestion } from './truckQuestions.js';
import type { AccessView, ActivityView, ChargerRouteView, ChargerView, ClaimView, ExchangeRateView, LeaderView, LonLat, OfficialView, PaidRewardsView, PassesView, PastReport, PersonView, PledgerRecord, PledgeView, ReporterView, RouteStation, RouteView, ScorerView, StationView } from './views.js';

const MAX_BBOX_DEGREES = 3;
const MAX_STATIONS = 500;
const MAX_PAID_REWARDS = 5;
const ACTIVITY_CACHE_S = 300;
const MIN_DISK_FREE = 0.15;
const CORRIDOR_M = 2000;
const EXPORT_PAGE = 1000;
const PUBKEY = '^[0-9a-f]{64}$';

export interface ApiDeps {
  scorer: Scorer;
  db: Db;
  stations: ReadonlyMap<StationId, Station>;
  chargers?: ReadonlyMap<ChargerId, Charger>;
  reference: ReferenceLookup;
  router: Router;
  /** For comparing prices across the border. Without it, each country has its own cheapest. */
  rates?: RateBook;
  /** Prices that a government publishes for each station */
  official?: OfficialBook;
  /** Copies what people sent to public relays */
  mirror?: Mirror;
  /** The share of the disk that is free, from 0 to 1 */
  diskFree?: () => number;
  /** Unix seconds */
  now: () => number;
  /** Finds the name a person uses on Nostr */
  nameOf?: NameLookup;
  /** Where people want messages about their pledges */
  messageTo?: MessageTo;
  /** Who may send, while the server is in beta. Left out, anyone may. */
  access?: Access;
  /** Stations that may be truck stops, to ask drivers about */
  truckQuestions?: ReadonlyMap<StationId, TruckQuestion>;
}

const lonLat = {
  type: 'array',
  items: [{ type: 'number', minimum: -180, maximum: 180 }, { type: 'number', minimum: -90, maximum: 90 }],
  minItems: 2,
  maxItems: 2,
};

/** Enough to fill the list under the truck mode banner */
const MAX_TRUCK_QUESTIONS = 20;
/** Enough to pick from in a list under the search box */
const MAX_SEARCH = 8;

/**
 * The HTTP API. It reads, apart from three things that people ask for with a signed request: passes for anonymous
 * reports, access while the server is in beta, and where messages about their pledges go.
 */
export function buildApi(deps: ApiDeps): FastifyInstance {
  const { scorer, db, reference, now } = deps;
  // A station that is gone stays in the list, for what was said about it, but is not shown.
  const index = new StationIndex([...deps.stations.values()].filter((s) => s.gone === undefined));
  const search = new StationSearch(deps.stations.values());
  const chargers = new StationIndex(deps.chargers?.values() ?? []);
  const api = Fastify({ ajv: { customOptions: { coerceTypes: false } } });
  void api.register(cors, { origin: '*' });
  // The map on the splash page, for people without an account, shows prices but not who said what about a station. The
  // web server there marks its requests with this header, and visitors cannot set it.
  api.addHook('preSerialization', async (req, _reply, payload: unknown) =>
    (req.headers['x-openfumes-public'] === '1' && Array.isArray(payload) ? payload.map(withoutPeople) : payload));

  const signedEvent = {
    type: 'object',
    required: ['id', 'pubkey', 'kind', 'created_at', 'content', 'tags', 'sig'],
    properties: {
      id: { type: 'string' }, pubkey: { type: 'string', pattern: PUBKEY }, kind: { type: 'integer' }, created_at: { type: 'integer' },
      content: { type: 'string' }, sig: { type: 'string' }, tags: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
    },
  };
  const pubkeyParam = { schema: { params: { type: 'object', properties: { pubkey: { type: 'string', pattern: PUBKEY } } } } };

  /** The driving route, or null once `reply` has been sent saying why there is none. */
  async function findRoute(from: LonLat, to: LonLat, reply: FastifyReply): Promise<Route | null> {
    try {
      return await deps.router.find(from, to);
    } catch (error) {
      if (error instanceof RouteNotFound) {
        void reply.code(404).send({ message: 'No route between those places' });
        return null;
      }
      if (error instanceof RouterBusy) {
        console.warn('The route planner is at its limit:', error.message);
        void reply.code(503).send({ message: 'Too many people are planning routes right now. Try again later.' });
        return null;
      }
      console.error('Router:', error);
      void reply.code(502).send({ message: 'The routing service is not answering' });
      return null;
    }
  }

  function officialAt(id: StationId, time: number): OfficialView | null {
    const found = deps.official?.at(id);
    const age = found && freshness(found.observedAt, time);
    return found && age && age !== 'expired' ? { source: OFFICIAL_SOURCE, date: found.date, observedAt: found.observedAt, freshness: age, prices: found.prices } : null;
  }

  type Pots = ReturnType<typeof scorer.pots>;
  function view(station: Station, pots: Pots): StationView {
    const country = countryOf(station);
    const { id, brand, lat, lon, region, truckPumps, clearanceIn, phone, hours, address, chain, pricePage } = station;
    const { facilities, suggestions: facilitySuggestions, trucksFrom } = scorer.facilities(id);
    const { name, source, suggestions, links } = scorer.naming(id);
    const time = now();
    const state = scorer.station(id);
    const prices = (state?.prices ?? []).map(({ fuel, payment, mills, observedAt, status, evidence, anonymous }) => ({
      fuel, payment, mills, observedAt, status, freshness: freshness(observedAt, time), evidence: evidence ?? null, ...(anonymous && { anonymous }),
    }));
    const pumps = (state?.pumps ?? []).filter((p) => isWarned(p, time));
    const priced = new Set(prices.filter((p) => p.freshness !== 'expired').map((p) => p.fuel));
    const estimate: StationView['estimate'] = {};
    for (const fuel of FUELS) {
      const mills = priced.has(fuel) ? null : reference(region, fuel, time);
      if (mills !== null) estimate[fuel] = mills;
    }
    const pot = pots.get(id);
    const official = officialAt(id, time);
    const optional = {
      ...(Object.keys(facilities).length > 0 && { facilities }), ...(facilitySuggestions.length > 0 && { facilitySuggestions }),
      ...(phone && { phone }), ...(hours && { hours }), ...(address && { address }), ...(truckPumps && { truckPumps }), ...(clearanceIn && { clearanceIn }),
      ...(trucksFrom && { trucksFrom }), ...(chain && { chain: { name: chain.chain, ...(chain.url && { url: chain.url }) } }), ...(pricePage && { pricePage }),
      ...(id.startsWith('atp:') && trucksFrom !== 'drivers' && { unconfirmed: true as const }),
    };
    const question = truckQuestionAt(station, facilities);
    return {
      id, name: name ?? station.name, nameSource: source, ...(source === 'list' && station.listedAs && { nameFrom: station.listedAs.from }), nameSuggestions: suggestions, nameLinks: links, brand, lat, lon, country, ...unitsIn(country), ...optional, prices, ...(official && { official }), pumps, estimate,
      potSats: pot?.sats ?? 0, verifiedSats: pot?.verifiedSats ?? 0, pledgeCount: pot?.count ?? 0, ...(pot?.autoSats ? { autoSats: pot.autoSats } : {}),
      ...(question && { truckQuestion: { sources: question.sources } }), ...(pot?.truckSats ? { truckSats: pot.truckSats } : {}),
    };
  }

  /**
   * Whether to ask drivers if semis can fill up at a station: when a sign says it may be a truck stop, or someone pledged
   * sats for an answer, and nobody has said yet, neither OpenStreetMap nor two drivers who agree.
   */
  function truckQuestionAt(station: Station, facilities: Facilities): TruckQuestion | null {
    if (facilities.trucks !== undefined || station.gone !== undefined) return null;
    return deps.truckQuestions?.get(station.id) ?? null;
  }

  /**
   * The stations in a box that have everything asked for. Pumps that belong to another station are left out, so that a
   * truck stop is on the map once, unless someone has reported a price or pledged sats at exactly those.
   */
  function stationsIn(box: Bbox, has: Facility[], pots: Pots, asked: Asked): Station[] {
    return index.within(box).filter((s) => asked.shows(s) && (has.length === 0 || hasAll(s, has)) && (!s.partOf || scorer.station(s.id) !== null || pots.has(s.id)) && !notThere(s));
  }

  /** A truck stop known only from a chain's list, where drivers agree that semis do not fill up: there is nothing to show. */
  function notThere(station: Station): boolean {
    return station.id.startsWith('atp:') && scorer.facilities(station.id).facilities.trucks === false;
  }

  /**
   * Whether a station has each thing asked for. Room for trucks also needs diesel, which counts as sold unless someone
   * says it is not, as it is for every usual fuel. Nothing else, such as DEF or showers, ever narrows truck mode.
   */
  function hasAll(station: Station, has: Facility[]): boolean {
    const { facilities } = scorer.facilities(station.id);
    return has.every((f) => facilities[f]) && (!has.includes('trucks') || facilities.diesel !== false);
  }

  const counts = db.prepare('SELECT count(*) AS reports, max(created_at) AS lastReportAt FROM reports');
  // Says no before the disk is full, while there is still time to look. Anything that watches the site can watch this.
  api.get('/v1/health', (_req, reply) => {
    const ok = (deps.diskFree?.() ?? 1) >= MIN_DISK_FREE;
    const { skipped, failed } = scorer.problems;
    const mirrors = deps.mirror?.state() ?? [];
    return reply.code(ok ? 200 : 503).send({
      ok, ...(!ok && { problem: 'The disk is nearly full' }), ...(counts.get() as object),
      // Only when there are any: stored events that were left out, and new ones that could not be stored. The log says why.
      ...(skipped > 0 && { skipped }), ...(failed > 0 && { failed }),
      ...(mirrors.length > 0 && { mirrors }),
      ...(deps.official?.date && { officialPrices: deps.official.date }),
    });
  });

  api.get('/v1/scorer', (): ScorerView => ({ pubkey: scorer.pubkey, rules: rulesAt(now()) }));

  // The same for everyone who asks for the same countries and slow to change, so it is worked out at most every few minutes.
  const activeIn = new Map<string, { view: ActivityView; at: number }>();
  api.get('/v1/activity', (req, reply) => {
    const time = now();
    const asked = countriesAsked(req);
    let active = activeIn.get(asked.key);
    if (!active || time - active.at >= ACTIVITY_CACHE_S) {
      const places = [...scorer.pricedStations()].flatMap((id) => {
        const station = deps.stations.get(id);
        const newest = Math.max(0, ...(scorer.station(id)?.prices ?? []).map((p) => p.observedAt));
        return station && station.gone === undefined && asked.shows(station) && newest > 0 ? [{ lat: station.lat, lon: station.lon, newest }] : [];
      });
      active = { view: activity(places, time), at: time };
      activeIn.set(asked.key, active);
    }
    return reply.header('cache-control', `public, max-age=${ACTIVITY_CACHE_S}`).send(active.view);
  });

  api.get<{ Querystring: { bbox?: string; has?: string } }>('/v1/stations', (req, reply) => {
    const box = parseBbox(req.query.bbox);
    if (typeof box === 'string') return reply.code(400).send({ message: box });
    const has = req.query.has ? req.query.has.split(',') : [];
    if (!has.every(isFacility)) return reply.code(400).send({ message: `has must be one or more of ${FACILITIES.join(', ')}` });
    const pots = scorer.pots(now());
    const found = stationsIn(box, has, pots, countriesAsked(req));
    if (found.length > MAX_STATIONS) {
      // Keep the ones with reports, then the ones nearest the middle.
      const [x, y] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
      const rank = new Map(found.map((s) => [s, scorer.station(s.id) ? -1 : Math.hypot(s.lon - x, s.lat - y)]));
      found.sort((a, b) => rank.get(a)! - rank.get(b)!);
    }
    return reply.send(found.slice(0, MAX_STATIONS).map((s) => view(s, pots)));
  });

  // Stations by name, brand, address or chain, nearest first to `near` (the middle of the map), for the search box.
  api.get<{ Querystring: { q?: string; near?: string } }>('/v1/search', (req, reply) => {
    const q = (req.query.q ?? '').trim();
    if (q.length < 2 || q.length > 100) return reply.code(400).send({ message: 'q must be 2 to 100 characters' });
    const [lon, lat] = (req.query.near ?? '').split(',').map(Number);
    const near: [number, number] | null = lon !== undefined && lat !== undefined && Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
    const pots = scorer.pots(now());
    // Names drivers agreed on change as reports come in, so they are looked up each time.
    const agreed = scorer.confirmedNames().map(({ stationId, name }) => ({ id: stationId, name }));
    // A station at exactly the address typed comes first, marked so the app can tell.
    const { shows } = countriesAsked(req);
    const atAddress = search.atAddress(q, near, MAX_SEARCH, shows);
    const exact = new Set(atAddress.map((s) => s.id));
    const named = search.find(q, near, MAX_SEARCH, agreed, shows).filter((s) => !exact.has(s.id));
    return reply.send([
      ...atAddress.map((s) => ({ ...view(s, pots), addressMatch: true as const })),
      ...named.slice(0, Math.max(0, MAX_SEARCH - atAddress.length)).map((s) => view(s, pots)),
    ]);
  });

  // Stations in a box that may be truck stops and still need a driver's answer, most likely first.
  api.get<{ Querystring: { bbox?: string } }>('/v1/truck-questions', (req, reply) => {
    const box = parseBbox(req.query.bbox);
    if (typeof box === 'string') return reply.code(400).send({ message: box });
    const pots = scorer.pots(now());
    const { shows } = countriesAsked(req);
    const asked = index.within(box).filter(shows).flatMap((s) => {
      const question = truckQuestionAt(s, scorer.facilities(s.id).facilities);
      return question ? [{ s, rank: question.priority + Math.min(10, (pots.get(s.id)?.truckSats ?? 0) / 100) }] : [];
    });
    return reply.send(asked.sort((a, b) => b.rank - a.rank).slice(0, MAX_TRUCK_QUESTIONS).map(({ s }) => view(s, pots)));
  });

  // The stations on a watch list, wherever they are. Ids that are not known, or no longer, are left out.
  api.post<{ Body: { ids: string[] } }>(
    '/v1/stations/by-id',
    { schema: { body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', maxItems: MAX_STATIONS, items: { type: 'string', maxLength: 40 } } } } } },
    (req): StationView[] => {
      const pots = scorer.pots(now());
      const { shows } = countriesAsked(req);
      return req.body.ids.flatMap((id) => {
        const station = isStationId(id) ? deps.stations.get(id) : undefined;
        return station && shows(station) ? [view(station, pots)] : [];
      });
    },
  );

  api.post<{ Body: { from: LonLat; to: LonLat; fuel: Fuel; has?: Facility[] } }>(
    '/v1/route',
    {
      schema: {
        body: {
          type: 'object',
          required: ['from', 'to', 'fuel'],
          properties: { from: lonLat, to: lonLat, fuel: { enum: FUELS }, has: { type: 'array', items: { enum: FACILITIES }, maxItems: FACILITIES.length } },
        },
      },
    },
    async (req, reply): Promise<RouteView | FastifyReply> => {
      const { from, to, fuel, has = [] } = req.body;
      const route = await findRoute(from, to, reply);
      if (!route) return reply;
      const pots = scorer.pots(now());
      const nearby = stationsIn(corridorBox(route.line, CORRIDOR_M), has, pots, countriesAsked(req));
      const stations: RouteStation[] = stationsAlongRoute(route.line, nearby, CORRIDOR_M).map(
        ({ station, alongM, offsetM }) => ({ ...view(station, pots), alongM, offsetM, cheapest: false }),
      );
      for (const cheapest of findCheapest(stations, fuel, deps.rates?.current() ?? null)) cheapest.cheapest = true;
      return { ...route, credit: deps.router.credit, stations };
    },
  );

  // For apps that show stations on both sides of the border. Null when there is no recent rate.
  api.get('/v1/exchange-rate', (): ExchangeRateView => ({ rate: deps.rates?.current() ?? null }));

  function chargerView(charger: Charger): ChargerView {
    const time = now();
    const reported = scorer.costs(charger.id).map(({ speed, cost, observedAt, status }) => ({ speed, cost, observedAt, status, freshness: chargeFreshness(observedAt, time) }));
    return { ...charger, reported };
  }

  api.get<{ Querystring: { bbox?: string; plug?: string; fast?: string } }>('/v1/chargers', (req, reply) => {
    const box = parseBbox(req.query.bbox);
    if (typeof box === 'string') return reply.code(400).send({ message: box });
    const { plug, fast } = req.query;
    if (plug !== undefined && !isPlug(plug)) return reply.code(400).send({ message: `plug must be one of ${PLUGS.join(', ')}` });
    const found = chargers.within(box).filter((c) => hasPort(c, plug, fast === '1'));
    const [x, y] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    return reply.send(fastestFirst(found, (c) => Math.hypot(c.lon - x, c.lat - y)).slice(0, MAX_STATIONS).map(chargerView));
  });

  api.post<{ Body: { from: LonLat; to: LonLat; plug?: Plug; fast?: boolean } }>(
    '/v1/route/chargers',
    {
      schema: {
        body: {
          type: 'object',
          required: ['from', 'to'],
          properties: { from: lonLat, to: lonLat, plug: { enum: PLUGS }, fast: { type: 'boolean' } },
        },
      },
    },
    async (req, reply): Promise<ChargerRouteView | FastifyReply> => {
      const { from, to, plug, fast } = req.body;
      const route = await findRoute(from, to, reply);
      if (!route) return reply;
      const nearby = chargers.within(corridorBox(route.line, CORRIDOR_M)).filter((c) => hasPort(c, plug, fast === true));
      const found = stationsAlongRoute(route.line, nearby, CORRIDOR_M).map(({ station, alongM, offsetM }) => ({ ...station, alongM, offsetM }));
      const kept = fastestFirst(found, (c) => c.offsetM).slice(0, MAX_STATIONS);
      return { ...route, credit: deps.router.credit, chargers: kept.sort((a, b) => a.alongM - b.alongM).map((c) => ({ ...c, ...chargerView(c) })), cut: found.length > kept.length };
    },
  );

  const isBlocked = db.prepare('SELECT 1 FROM blocked WHERE id = ?');
  const awards = db.prepare(`
    SELECT report_id AS reportId, station_id AS stationId, fuel, payment, points, reason
    FROM awards WHERE pubkey = ? ORDER BY seq DESC LIMIT 50`);
  const nameAwards = db.prepare(`
    SELECT name_id AS reportId, station_id AS stationId, points, reason
    FROM name_awards WHERE pubkey = ? ORDER BY seq DESC LIMIT 50`);
  const chargeAwards = db.prepare(`
    SELECT report_id AS reportId, charger_id AS chargerId, speed, points, reason
    FROM charge_awards WHERE pubkey = ? ORDER BY seq DESC LIMIT 50`);
  api.get<{ Params: { pubkey: string } }>(
    '/v1/reporters/:pubkey',
    pubkeyParam,
    (req): ReporterView => {
      const { pubkey } = req.params;
      const now = scorer.currentKey(pubkey);
      const mine = (query: typeof awards) => (isBlocked.get(pubkey) ? [] : query.all(pubkey));
      return {
        movedTo: now === pubkey ? null : now,
        days: scorer.passes.daysReported(scorer.keysOf(pubkey)),
        ...(scorer.totals().get(pubkey) ?? { points: 0, accepted: 0 }),
        ...(scorer.isAtLimit(pubkey) && { atLimit: true as const }),
        awards: mine(awards) as ReporterView['awards'],
        nameAwards: mine(nameAwards) as ReporterView['nameAwards'],
        chargeAwards: mine(chargeAwards) as ReporterView['chargeAwards'],
      };
    },
  );

  const history = pastReports(db, {
    station: (id) => scorer.naming(id).name ?? deps.stations.get(id)?.name ?? null,
    charger: (id) => deps.chargers?.get(id)?.name ?? null,
  });
  api.get<{ Params: { pubkey: string } }>('/v1/reporters/:pubkey/reports', pubkeyParam, (req): PastReport[] => {
    const asked = countriesAsked(req);
    return history(req.params.pubkey).filter((r) => r.charge !== null || asked.includes(countryPricedIn(r)));
  });

  api.get<{ Querystring: { station?: string; pledger?: string } }>('/v1/pledges', (req, reply): PledgeView[] | object => {
    const { station, pledger } = req.query;
    const time = now();
    let found;
    if (station && !pledger && isStationId(station)) found = scorer.pledges.openAt(station, time);
    else if (pledger && !station && new RegExp(PUBKEY).test(pledger)) found = scorer.pledges.openBy(pledger, time);
    else return reply.code(400).send({ statusCode: 400, message: 'Give a station id or a pledger key' });
    const pots = scorer.pots(time);
    const { shows } = countriesAsked(req);
    const stationOf = (id: StationId) => {
      const known = deps.stations.get(id);
      return known && shows(known) ? view(known, pots) : null;
    };
    return found
      .map((p) => ({ ...p, record: scorer.pledges.record(p.pubkey, time), station: stationOf(p.stationId) }))
      .sort((a, b) => Number(b.record.verified) - Number(a.record.verified)); // otherwise in the order found
  });

  // Every station with sats waiting, wherever it is, for people who go looking for them. Verified sats first, automatic rewards last.
  api.get('/v1/bounties', (req): StationView[] => {
    const pots = scorer.pots(now());
    const { shows } = countriesAsked(req);
    const found: Station[] = [];
    for (const id of pots.keys()) {
      const station = deps.stations.get(id);
      if (station && station.gone === undefined && shows(station)) found.push(station);
    }
    return found
      .map((s) => view(s, pots))
      .sort((a, b) => b.verifiedSats - a.verifiedSats || b.potSats - a.potSats || (b.autoSats ?? 0) - (a.autoSats ?? 0))
      .slice(0, MAX_STATIONS);
  });

  api.get('/v1/rewards-paid', (): PaidRewardsView => {
    const { recent, ...totals } = scorer.pledges.paid(MAX_PAID_REWARDS);
    return {
      ...totals,
      recent: recent.map(({ stationId, ...r }) => {
        const station = deps.stations.get(stationId);
        return { ...r, stationName: scorer.naming(stationId).name ?? station?.name ?? UNNAMED, address: station?.address ?? null };
      }),
    };
  });

  api.get<{ Querystring: { pledger?: string; reporter?: string } }>(
    '/v1/claims',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { pledger: { type: 'string', pattern: PUBKEY }, reporter: { type: 'string', pattern: PUBKEY } },
          oneOf: [{ required: ['pledger'] }, { required: ['reporter'] }],
        },
      },
    },
    (req): ClaimView[] => {
      const { pledger, reporter } = req.query;
      const totals = scorer.totals();
      const points = (pubkey: string) => totals.get(pubkey)?.points ?? 0;
      const nameOf = (id: StationId) => scorer.naming(id).name ?? UNNAMED;
      const claims = pledger
        ? scorer.pledges.claims('pledger', pledger, now(), points, nameOf)
        : scorer.pledges.claims('reporter', reporter!, now(), points, nameOf);
      // What is owed is owed, whatever the app. Only a price that it would show wrong is left out.
      const { shows } = countriesAsked(req);
      return claims.map(({ price, ...claim }) => ({ ...claim, ...(price && shows(deps.stations.get(claim.stationId)) && { price }) }));
    },
  );

  api.get<{ Params: { pubkey: string } }>('/v1/pledgers/:pubkey', pubkeyParam, (req): PledgerRecord =>
    scorer.pledges.record(req.params.pubkey, now()),
  );

  // Only for people who have reported or pledged here, so this cannot be used to look up anyone on Nostr.
  const isKnown = db.prepare('SELECT EXISTS (SELECT 1 FROM reports WHERE pubkey = ?) OR EXISTS (SELECT 1 FROM pledges WHERE pubkey = ?) OR EXISTS (SELECT 1 FROM names WHERE pubkey = ?) OR EXISTS (SELECT 1 FROM charge_reports WHERE pubkey = ?)').pluck();
  api.get<{ Params: { pubkey: string } }>('/v1/people/:pubkey', pubkeyParam, async (req): Promise<PersonView> => {
    const { pubkey } = req.params;
    return { name: deps.nameOf && isKnown.get(pubkey, pubkey, pubkey, pubkey) === 1 ? await deps.nameOf(pubkey) : null };
  });

  const access = deps.access ?? new Access({ approvedPath: null, requestsPath: null, now });
  api.get<{ Params: { pubkey: string } }>('/v1/access/:pubkey', pubkeyParam, (req, reply) =>
    reply.header('cache-control', 'no-store').send(access.view(req.params.pubkey)));
  api.post<{ Body: AccessAsk }>(
    '/v1/access',
    {
      schema: {
        body: {
          type: 'object',
          required: ['auth', 'contact', 'area', 'invite'],
          properties: {
            auth: signedEvent,
            contact: { type: 'string', maxLength: 400 },
            area: { type: 'string', maxLength: 200 },
            invite: { type: ['string', 'null'], maxLength: 64 },
          },
        },
      },
    },
    (req, reply): AccessView | FastifyReply => {
      try {
        return access.ask(req.body);
      } catch (error) {
        if (error instanceof AccessRefused) return reply.code(error.status).send({ message: error.message });
        throw error;
      }
    },
  );

  // Write only: nothing answers which key gets the messages of which.
  const messageTo = deps.messageTo ?? new MessageTo({ path: null, now });
  api.post<{ Body: { auth: Event; to: string | null } }>(
    '/v1/message-to',
    {
      schema: {
        body: {
          type: 'object',
          required: ['auth', 'to'],
          properties: {
            auth: {
              type: 'object',
              required: ['id', 'pubkey', 'kind', 'created_at', 'content', 'tags', 'sig'],
              properties: {
                id: { type: 'string' }, pubkey: { type: 'string', pattern: PUBKEY }, kind: { type: 'integer' }, created_at: { type: 'integer' },
                content: { type: 'string' }, sig: { type: 'string' }, tags: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
              },
            },
            to: { type: ['string', 'null'], maxLength: 64 },
          },
        },
      },
    },
    (req, reply) => {
      try {
        messageTo.set(req.body.auth, req.body.to);
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof MessageToRefused) return reply.code(error.status).send({ message: error.message });
        throw error;
      }
    },
  );

  api.get('/v1/passes', () => ({ keys: scorer.passes.keys() }));

  api.post<{ Body: { auth: Event; keyId: string; blinded: string[] } }>(
    '/v1/passes',
    {
      schema: {
        body: {
          type: 'object',
          required: ['auth', 'keyId', 'blinded'],
          properties: {
            auth: signedEvent,
            keyId: { type: 'string' },
            blinded: { type: 'array', maxItems: PASSES_PER_PERIOD, items: { type: 'string', maxLength: 400 } },
          },
        },
      },
    },
    (req, reply): PassesView | FastifyReply => {
      const { auth, keyId, blinded } = req.body;
      try {
        return scorer.passes.issue(auth, keyId, blinded, (key) => scorer.keysOf(key), (keys) => keys.some((k) => access.isApproved(k)));
      } catch (error) {
        if (error instanceof PassRefused) return reply.code(error.status).send({ message: error.message });
        throw error;
      }
    },
  );

  api.get('/v1/leaderboard', (): LeaderView[] =>
    [...scorer.totals()]
      .map(([pubkey, total]) => ({ pubkey, ...total }))
      .sort((a, b) => b.points - a.points || (a.pubkey < b.pubkey ? -1 : 1))
      .slice(0, 50),
  );

  function withPlace<T extends { stationId: StationId }>(entry: T) {
    const { lat, lon, name, address, chain, country } = deps.stations.get(entry.stationId)!;
    // A truck stop from a chain's list is not in OpenStreetMap, so the admin page has nowhere else to read it from.
    const listed = entry.stationId.startsWith('atp:') ? { name, ...(address && { address }), ...(chain && { chain: chain.chain, ...(chain.url && { url: chain.url }) }) } : {};
    return { ...entry, lat, lon, ...(country && { country }), ...listed };
  }
  const listed = <T extends { stationId: StationId }>(req: FastifyRequest, entries: T[]) => {
    const { shows } = countriesAsked(req);
    return entries.filter((e) => shows(deps.stations.get(e.stationId))).map(withPlace);
  };
  api.get('/v1/station-names', (req) => listed(req, scorer.confirmedNames()));
  api.get('/v1/station-facilities', (req) => listed(req, scorer.confirmedFacilities()));
  api.get('/v1/station-overruled', (req) => listed(req, scorer.overruled()));

  // Together these are everything needed to replay the scoring, besides the station list. Reports from other countries than
  // the US are left out unless asked for, like their stations.
  const reportPage = db.prepare('SELECT seq, json FROM reports WHERE seq > ? AND id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked) ORDER BY seq LIMIT ?');
  function* reports(asked: Asked) {
    // In pages, because an open query would block the scorer from storing reports while a slow client downloads.
    for (let after = 0; ; ) {
      const rows = reportPage.all(after, EXPORT_PAGE) as { seq: number; json: string }[];
      if (rows.length === 0) return;
      yield rows.filter(({ json }) => asked.all || asked.includes(pricedIn(json))).map(({ seq, json }) => `{"seq":${seq},"event":${json}}\n`).join('');
      after = rows.at(-1)!.seq;
    }
  }
  api.get('/v1/export/reports.ndjson', (req, reply) =>
    reply.type('application/x-ndjson').send(Readable.from(reports(countriesAsked(req)))),
  );

  const halves = db.prepare(`
    SELECT m.after_report AS afterReport, h.json FROM moves m JOIN move_halves h ON h.from_key = m.from_key AND h.to_key = m.to_key
    ORDER BY m.seq, h.signed_by`);
  api.get('/v1/export/moves.ndjson', (_req, reply) =>
    reply.type('application/x-ndjson').send(
      (halves.all() as { afterReport: number; json: string }[]).map((h) => `{"afterReport":${h.afterReport},"event":${h.json}}\n`).join(''),
    ),
  );

  api.get('/v1/export/facilities.ndjson', (_req, reply) =>
    reply.type('application/x-ndjson').send(scorer.facilityReports.all().map((f) => JSON.stringify(f) + '\n').join('')),
  );

  api.get('/v1/export/names.ndjson', (_req, reply) =>
    reply.type('application/x-ndjson').send(scorer.names.all().map((n) => JSON.stringify(n) + '\n').join('')),
  );

  api.get('/v1/export/charging.ndjson', (_req, reply) =>
    reply.type('application/x-ndjson').send(scorer.charges.all().map(({ afterMove, afterReport, event }) => JSON.stringify({ afterMove, afterReport, event }) + '\n').join('')),
  );

  const references = db.prepare(
    'SELECT region, fuel, valid_from AS validFrom, mills FROM reference ORDER BY valid_from, region, fuel',
  );
  api.get('/v1/export/references.ndjson', (_req, reply) =>
    reply.type('application/x-ndjson').send(references.all().map((r) => JSON.stringify(r) + '\n').join('')),
  );

  return api;
}

/** Whether a charger has one port that fits both wishes. */
function hasPort(charger: Charger, plug: Plug | undefined, fast: boolean): boolean {
  return charger.ports.some((p) => (plug === undefined || p.plug === plug) && (!fast || p.fast));
}

/** For when there are too many to send: fast chargers matter most to someone on the road, then the closest. */
function fastestFirst<T extends Charger>(chargers: T[], away: (charger: T) => number): T[] {
  return [...chargers].sort((a, b) => Number(hasPort(b, undefined, true)) - Number(hasPort(a, undefined, true)) || away(a) - away(b));
}

/** The countries that a request asks for */
interface Asked {
  /** The same for the same countries */
  key: string;
  all: boolean;
  includes: (country: Country | null) => boolean;
  /** Whether to send a station. One that is not known is in no other country. */
  shows: (station: Station | undefined) => boolean;
}

/**
 * Which countries' stations and prices to send. A client names those whose currency and unit it can show, such as
 * `countries=US,CA`. One that names none is from before there was more than one, and would show 1.599 Canadian dollars a
 * litre as $1.599 a gallon, so it gets the US only. `countries=all` is for copying the data without showing it.
 */
function countriesAsked(req: FastifyRequest): Asked {
  const { countries } = req.query as { countries?: unknown };
  const names = typeof countries === 'string' && countries !== '' ? countries.split(',') : ['US'];
  const all = names.includes('all');
  const asked = new Set(all ? (Object.keys(COUNTRIES) as Country[]) : names.filter(isCountry));
  const includes = (country: Country | null) => country !== null && asked.has(country);
  return { key: [...asked].sort().join(), all, includes, shows: (station) => includes(countryOf(station)) };
}

/** The country whose units a stored report is in */
function pricedIn(json: string): Country | null {
  const { tags } = JSON.parse(json) as Event;
  const tag = (name: string) => tags.find((t) => t[0] === name)?.[1];
  return countryPricedIn({ currency: tag('currency'), unit: tag('unit') });
}

/** The box, or what is wrong with it. */
function parseBbox(text: string | undefined): Bbox | string {
  const parts = (text ?? '').split(',');
  const numbers = parts.map((p) => (p.trim() === '' ? NaN : Number(p)));
  const wrong = 'bbox must be west,south,east,north in degrees';
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) return wrong;
  const [west, south, east, north] = numbers as Bbox;
  if (west >= east || south >= north) return wrong;
  return east - west > MAX_BBOX_DEGREES || north - south > MAX_BBOX_DEGREES ? 'Zoom in' : [west, south, east, north];
}

/** The cheapest station, going by the exchange rate where the route crosses the border. Without a rate, the cheapest in each country. */
function findCheapest(stations: RouteStation[], fuel: Fuel, rate: ExchangeRate | null): RouteStation[] {
  const cheapest = new Map<Country, { station: RouteStation; mills: number }>();
  for (const station of stations) {
    const country = countryOf(station);
    const { official } = station;
    const posted = (official?.prices ?? []).map((p) => ({ ...p, payment: 'credit' as const, observedAt: official!.observedAt, freshness: official!.freshness }));
    for (const p of newerPrices(station.prices, posted)) {
      const recent = p.freshness === 'fresh' || p.freshness === 'aging';
      if (p.fuel !== fuel || p.payment !== 'credit' || !recent) continue;
      if (p.mills < (cheapest.get(country)?.mills ?? Infinity)) cheapest.set(country, { station, mills: p.mills });
    }
  }
  const best = [...cheapest].map(([country, { station, mills }]) => ({ station, cost: rate ? convertMills(mills, country, 'US', rate) : mills }));
  if (rate) best.sort((a, b) => a.cost - b.cost).splice(1);
  return best.map(({ station }) => station);
}

/** A station as the public map gets it: without the keys of the drivers who suggested its name or what it has. */
export function withoutPeople(item: unknown): unknown {
  if (typeof item !== 'object' || item === null || !('nameSuggestions' in item)) return item;
  const { facilitySuggestions: _, ...station } = item as StationView;
  return { ...station, nameSuggestions: [] };
}
