import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface Config {
  scorerSecretKeyHex: string;
  relayUrls: string[];
  /** Where people's profiles are looked up, to find their Lightning address */
  profileRelayUrls: string[];
  /** Public relays that get a copy of what people sent. None by default. */
  mirrorRelayUrls: string[];
  /** While this file exists, nothing more is copied to them */
  mirrorPausePath: string | null;
  /** Where routes come from: an OSRM-compatible server, or openrouteservice with a key */
  router: { osrmUrl: string } | { orsUrl: string; orsKey: string };
  eiaApiKey: string | null;
  eiaUrl: string;
  /** Ontario's weekly price survey, or null to go without */
  ontarioPricesUrl: string | null;
  /** Quebec's official prices at each station, or null to go without and forget the stored ones */
  quebecPricesUrl: string | null;
  /** Where the exchange rate comes from, or null to go without */
  exchangeUrl: string | null;
  dbPath: string;
  stationsPath: string;
  /** May be missing, which leaves electric chargers out */
  chargersPath: string;
  /** Truck stops from the chains' own store lists. Without the file there are none. */
  chainStopsPath: string;
  /** Stores of other chains that post their prices online. Without the file there are no links to them. */
  pricePagesPath: string;
  /** Stations that may be truck stops, for asking drivers. Without the file there are no such questions. */
  truckQuestionsPath: string;
  /** A list of keys and events to ignore, if there is one */
  blockedPath: string | null;
  /** Where the separate keys for messages about pledges are kept, if this server sends such messages */
  messageToPath: string | null;
  /** The keys approved on the admin page, if only they may send */
  approvedPath: string | null;
  /** Where requests for access from the app are kept for the admin page */
  accessRequestsPath: string | null;
  host: string;
  port: number;
}

/** Read the environment. Throws, naming the variable, when a value is missing or malformed. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const required = (name: string): string => env[name] || fail(name, 'is not set');

  const scorerSecretKeyHex = required('SCORER_SECRET_KEY');
  if (!/^[0-9a-f]{64}$/.test(scorerSecretKeyHex)) fail('SCORER_SECRET_KEY', 'is not 64 hex digits');
  const port = Number(env.PORT || 4180);
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('PORT', 'is not a port number');

  const shipped = env.STATIONS_PATH || '../../data/stations.ndjson';
  // The nightly update writes its own list. Until its first run, the one that came with the app is used.
  const updated = env.UPDATED_STATIONS_PATH;
  const stationsPath = updated && existsSync(updated) ? updated : shipped;
  return {
    scorerSecretKeyHex,
    relayUrls: list(required('RELAY_URLS')),
    profileRelayUrls: list(env.PROFILE_RELAY_URLS || 'wss://purplepag.es,wss://relay.damus.io,wss://nos.lol'),
    mirrorRelayUrls: list(env.MIRROR_RELAY_URLS || ''),
    mirrorPausePath: env.MIRROR_PAUSE_PATH || null,
    router: env.ORS_API_KEY
      ? { orsUrl: (env.ORS_URL || 'https://api.heigit.org/openrouteservice').replace(/\/+$/, ''), orsKey: env.ORS_API_KEY }
      : { osrmUrl: (env.ROUTER_URL || fail('ROUTER_URL', 'is not set, and neither is ORS_API_KEY')).replace(/\/+$/, '') },
    eiaApiKey: env.EIA_API_KEY || null,
    eiaUrl: (env.EIA_URL || 'https://api.eia.gov/v2').replace(/\/+$/, ''),
    ontarioPricesUrl: optional(env.ONTARIO_PRICES_URL, 'https://www.ontario.ca/v1/files/fuel-prices/fueltypesall.csv'),
    quebecPricesUrl: optional(env.QUEBEC_PRICES_URL, 'https://www.donneesquebec.ca/recherche/api/3/action/datastore_search?resource_id=58f9e2ee-9873-483e-9341-63c4e42fb520'),
    exchangeUrl: optional(env.EXCHANGE_RATE_URL, 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1'),
    dbPath: env.DB_PATH || '../../data/scorer.sqlite',
    stationsPath,
    chargersPath: env.CHARGERS_PATH || join(dirname(shipped), 'chargers.ndjson'),
    chainStopsPath: env.CHAIN_STOPS_PATH || join(dirname(shipped), 'chain-stops.ndjson'),
    pricePagesPath: env.PRICE_PAGES_PATH || join(dirname(shipped), 'price-pages.ndjson'),
    truckQuestionsPath: env.TRUCK_QUESTIONS_PATH || join(dirname(shipped), 'truck-questions.ndjson'),
    blockedPath: env.BLOCKED_PATH || null,
    messageToPath: env.MESSAGE_TO_PATH || null,
    approvedPath: env.APPROVED_PATH || null,
    accessRequestsPath: env.ACCESS_REQUESTS_PATH || null,
    host: env.HOST || '127.0.0.1',
    port,
  };
}

/** An address with a default, which `no` turns off */
const optional = (value: string | undefined, usual: string): string | null => (value === 'no' ? null : value || usual);

function list(text: string): string[] {
  return text.split(',').map((item) => item.trim()).filter(Boolean);
}

function fail(name: string, problem: string): never {
  throw new Error(`${name} ${problem}`);
}
