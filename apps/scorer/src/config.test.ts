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
    dbPath: '../../data/scorer.sqlite',
    stationsPath: '../../data/stations.ndjson',
    chargersPath: '../../data/chargers.ndjson',
    blockedPath: null,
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
