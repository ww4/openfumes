import { MessageTo } from './messageTo.js';
import { Access } from './access.js';
import { existsSync, statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { KIND_ZAP_RECEIPT } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { block, loadBlocked } from './blocked.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { makeProviderLookup } from './lightning.js';
import { SimplePool } from './nostr.js';
import { makeNameLookup } from './people.js';
import { Mirror } from './mirror.js';
import { fetchPublicJson } from './publicHttp.js';
import { followOfficial, OfficialBook } from './official.js';
import { makePublisher } from './publish.js';
import { fetchRate, RateBook } from './exchange.js';
import { fetchOntario, fetchReferences, makeReferenceLookup, saveReferences, saveSeedIfEmpty } from './reference.js';
import { orsRouter, osrmRouter, rememberRoutes } from './router.js';
import { loadChargers, loadStations, moveStations, renamesOf, withChainStops, withPricePages } from './stations.js';
import { loadTruckQuestions, withListedNames } from './truckQuestions.js';
import { subscribe } from './subscribe.js';

const REFRESH_MS = 24 * 60 * 60 * 1000;
const OVERLAP_S = 600;
const CHECK_MS = 10 * 60 * 1000;
const REPUBLISH_RETRY_MS = 30_000;

const config = loadConfig(process.env);
const now = () => Math.floor(Date.now() / 1000);
const secretKey = Uint8Array.from(Buffer.from(config.scorerSecretKeyHex, 'hex'));
const scorerPubkey = getPublicKey(secretKey);

const stations = withPricePages(withChainStops(loadStations(config.stationsPath), config.chainStopsPath), config.pricePagesPath);
const chargers = loadChargers(config.chargersPath);
const db = openDb(config.dbPath);
saveSeedIfEmpty(db);
const renamed = renamesOf(stations);
moveStations(db, renamed);
const truckQuestions = loadTruckQuestions(config.truckQuestionsPath, renamed);
console.log(`Store lists name ${withListedNames(stations, truckQuestions)} more stations that OpenStreetMap has no name for`);

async function refreshReferences(apiKey: string): Promise<void> {
  try {
    saveReferences(db, await fetchReferences(config.eiaUrl, apiKey), now());
  } catch (error) {
    console.error('Could not refresh reference prices, keeping the stored ones:', error);
  }
}
if (config.eiaApiKey) {
  const key = config.eiaApiKey;
  await refreshReferences(key);
  setInterval(() => void refreshReferences(key), REFRESH_MS).unref();
} else {
  console.warn('EIA_API_KEY is not set: reference prices will stay at the last stored week');
}

const { ontarioPricesUrl, exchangeUrl } = config;
const rates = new RateBook(db, now);
/** Once now, without holding up the start, and then every day. When it fails, what is stored stays. */
function daily(what: string, work: () => Promise<void>): void {
  const run = () => void work().catch((error: unknown) => console.error(`Could not refresh ${what}, keeping what is stored:`, error));
  run();
  setInterval(run, REFRESH_MS).unref();
}
if (ontarioPricesUrl) daily('Ontario prices', async () => saveReferences(db, await fetchOntario(ontarioPricesUrl), now()));
if (exchangeUrl) daily('the exchange rate', async () => rates.save(await fetchRate(exchangeUrl)));

const official = new OfficialBook(db, stations, now);
if (config.quebecPricesUrl) followOfficial(official, config.quebecPricesUrl, now);
else official.clear();

const reference = makeReferenceLookup(db);
const profiles = new SimplePool();
const profileRelays = [...new Set([...config.relayUrls, ...config.profileRelayUrls])];
const findProfile = (pubkey: string) => profiles.get(profileRelays, { kinds: [0], authors: [pubkey] }, { maxWait: 5000 });
const access = new Access({ approvedPath: config.approvedPath, requestsPath: config.accessRequestsPath, now });
const scorer = new Scorer({
  db, now, renamed, isApproved: (pubkey) => access.isApproved(pubkey), officialSince: (id, at) => official.countsFrom(id, at),
  providerOf: makeProviderLookup({
    findProfile,
    fetchJson: fetchPublicJson,
    now,
  }),
  ctx: { stations, reference, scorerPubkey },
  chargers,
  publish: makePublisher(config.relayUrls, secretKey),
});
block(db, loadBlocked(config.blockedPath), scorer.moves.all());
scorer.replay();

// The relay may still be starting, so this is tried until it works.
void (async () => {
  while (!(await scorer.republishBlocked())) await sleep(REPUBLISH_RETRY_MS, undefined, { ref: false });
})();

const newest = db
  .prepare('SELECT max(at) FROM (SELECT max(created_at) AS at FROM reports UNION ALL SELECT max(created_at) FROM pledges UNION ALL SELECT max(created_at) FROM names UNION ALL SELECT max(created_at) FROM charge_reports)')
  .pluck().get() as number | null;
const unsubscribe = subscribe(config.relayUrls, newest === null ? 0 : newest - OVERLAP_S, {
  onBacklog: (events) => scorer.handleBacklog(events),
  onEvent: (event) => void scorer.handleEvent(event).catch((error: unknown) => console.error(`Event ${event.id}:`, error)),
});

// A wallet service may not be able to reach the app's own relay, for one when that is behind a login. The app names the
// public relays in its payment request too, so the receipt is looked for there.
const findReceipts = async (claimIds: string[]) =>
  (await Promise.all(chunks(claimIds, 50).map((ids) => profiles.querySync(profileRelays, { kinds: [KIND_ZAP_RECEIPT], '#e': ids, limit: 500 }, { maxWait: 10_000 })))).flat();
const { mirrorPausePath } = config;
const mirror = new Mirror({
  db, relays: config.mirrorRelayUrls, now, sign: (template) => finalizeEvent(template, secretKey), isEstablished: (pubkey) => scorer.pledges.isEstablished(pubkey),
  paused: () => mirrorPausePath !== null && existsSync(mirrorPausePath),
});
const logged = (work: Promise<unknown>) => void work.catch((error: unknown) => console.error('Regular check:', error));
setInterval(() => {
  logged(scorer.retryFailed());
  logged(scorer.collectReceipts(findReceipts));
  logged(scorer.checkReceipts());
  logged(mirror.run());
}, CHECK_MS).unref();
setInterval(() => logged(mirror.check()), REFRESH_MS).unref();

const router = rememberRoutes(
  'orsKey' in config.router ? orsRouter(config.router.orsUrl, config.router.orsKey) : osrmRouter(config.router.osrmUrl),
  now,
);
const diskFree = () => {
  const { bavail, blocks } = statfsSync(dirname(config.dbPath));
  return bavail / blocks;
};
const api = buildApi({ scorer, db, mirror, stations, chargers, truckQuestions, reference, router, rates, official, diskFree, now, nameOf: makeNameLookup({ findProfile, now }), access, messageTo: new MessageTo({ path: config.messageToPath, now }) });
const address = await api.listen({ host: config.host, port: config.port });
console.log(`Scorer ${scorerPubkey} with ${stations.size} stations, ${chargers.size} chargers and ${truckQuestions.size} possible truck stops on ${address}`);

function chunks<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    unsubscribe();
    void api.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
}
