import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from './config.js';

const env = {
  SCORER_SECRET_KEY: '1'.repeat(64),
  RELAY_URLS: 'wss://one.example, wss://two.example',
  ROUTER_URL: 'https://router.example/',
};

test('reads required values and fills in defaults', () => {
  expect(loadConfig(env)).toEqual({
    scorerSecretKeyHex: '1'.repeat(64),
    relayUrls: ['wss://one.example', 'wss://two.example'],
    profileRelayUrls: ['wss://purplepag.es', 'wss://relay.damus.io', 'wss://nos.lol'],
    mirrorRelayUrls: [],
    mirrorPausePath: null,
    router: { osrmUrl: 'https://router.example' },
    eiaApiKey: null,
    eiaUrl: 'https://api.eia.gov/v2',
    ontarioPricesUrl: 'https://www.ontario.ca/v1/files/fuel-prices/fueltypesall.csv',
    quebecPricesUrl: 'https://www.donneesquebec.ca/recherche/api/3/action/datastore_search?resource_id=58f9e2ee-9873-483e-9341-63c4e42fb520',
    exchangeUrl: 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1',
    dbPath: '../../data/scorer.sqlite',
    stationsPath: '../../data/stations.ndjson',
    chargersPath: '../../data/chargers.ndjson',
    chainStopsPath: '../../data/chain-stops.ndjson',
    pricePagesPath: '../../data/price-pages.ndjson',
    truckQuestionsPath: '../../data/truck-questions.ndjson',
    blockedPath: null,
    messageToPath: null,
    approvedPath: null,
    accessRequestsPath: null,
    host: '127.0.0.1',
    port: 4180,
  });
});

test.each(['SCORER_SECRET_KEY', 'RELAY_URLS', 'ROUTER_URL'])('throws when %s is missing', (name) => {
  expect(() => loadConfig({ ...env, [name]: '' })).toThrow(name);
});

test('rejects a malformed key without printing it', () => {
  expect(() => loadConfig({ ...env, SCORER_SECRET_KEY: 'nsec1secret' })).toThrow(/^(?!.*nsec1secret)/);
});

test('rejects a bad port', () => {
  expect(() => loadConfig({ ...env, PORT: 'http' })).toThrow('PORT');
});

test('an openrouteservice key is used instead of a routing server', () => {
  const { ROUTER_URL: _, ...rest } = env;
  expect(loadConfig({ ...rest, ORS_API_KEY: 'secret' }).router).toEqual({ orsUrl: 'https://api.heigit.org/openrouteservice', orsKey: 'secret' });
});

test('uses the updated station list once it is there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfumes-'));
  const updated = join(dir, 'stations.ndjson');
  const shipped = { ...env, STATIONS_PATH: '/app/data/stations.ndjson', UPDATED_STATIONS_PATH: updated };
  expect(loadConfig(shipped)).toMatchObject({ stationsPath: '/app/data/stations.ndjson', chargersPath: '/app/data/chargers.ndjson' });
  writeFileSync(updated, '');
  expect(loadConfig(shipped)).toMatchObject({ stationsPath: updated, chargersPath: '/app/data/chargers.ndjson' });
});
