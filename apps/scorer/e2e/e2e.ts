// Checks a real relay and scorer together: `pnpm e2e`, with strfry on the PATH. It starts its own copies on free
// ports with their data in a temporary folder, so it never touches a running server or sends anything outside.
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildChargeReportTemplate, buildFacilitiesTemplate, buildMoveTemplate, buildPledgeTemplate, buildPointsTemplate, buildReportTemplate, buildStationNameTemplate, UNNAMED } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { SimplePool } from '../src/nostr.js';
import type { ChargerView, ClaimView, ReporterView, StationView } from '../src/views.js';

const scorerDir = fileURLToPath(new URL('..', import.meta.url));
const policy = fileURLToPath(new URL('../../../infra/write-policy.mjs', import.meta.url));
const example = fileURLToPath(new URL('../../../examples/fuel-log/publish.mjs', import.meta.url));
const STATION = { id: 'osm:node/1', name: 'Test Stop', brand: null, lat: 38.5, lon: -89.8, region: 'PADD2' };
const BLANK = { ...STATION, id: 'osm:node/2', name: UNNAMED, lat: 38.6 };
const { lat, lon } = STATION;
const CHARGER = {
  id: 'afdc:1', name: 'Test Charger', network: null, address: '', lat, lon, hours: null, customersOnly: false, teslaOnly: false, price: null,
  ports: [{ plug: 'ccs', kw: 150, fast: true, count: 2 }],
};

const dir = await mkdtemp(join(tmpdir(), 'openfumes-e2e-'));
const running = new Set<ChildProcess>();
const now = () => Math.floor(Date.now() / 1000);

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

const scorerKey = generateSecretKey();
const [relayPort, apiPort] = [await freePort(), await freePort()];
const relayUrl = `ws://127.0.0.1:${relayPort}`;
const api = `http://127.0.0.1:${apiPort}/v1`;

function start(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): ChildProcess {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', process.env.VERBOSE ? 'inherit' : 'ignore'] });
  child.on('error', (error) => console.error(`Could not start ${command}:`, error.message));
  running.add(child);
  return child;
}

async function stop(child: ChildProcess): Promise<void> {
  running.delete(child);
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  child.kill('SIGTERM');
  await once(child, 'exit');
}

const startScorer = () =>
  start(process.execPath, ['--import', 'tsx', 'src/main.ts'], scorerDir, {
    SCORER_SECRET_KEY: Buffer.from(scorerKey).toString('hex'),
    RELAY_URLS: relayUrl, PROFILE_RELAY_URLS: relayUrl,
    ROUTER_URL: 'http://127.0.0.1:9', EIA_API_KEY: '', ONTARIO_PRICES_URL: 'no', EXCHANGE_RATE_URL: 'no', QUEBEC_PRICES_URL: 'no',
    DB_PATH: join(dir, 'scorer.sqlite'), STATIONS_PATH: join(dir, 'stations.ndjson'),
    HOST: '127.0.0.1', PORT: String(apiPort),
  });

/** Ask until the answer is right, for up to ten seconds. */
async function eventually<T>(path: string, isRight: (answer: T) => boolean): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(100)) {
    last = await fetch(api + path).then((r) => r.json(), (error: unknown) => String(error));
    try {
      if (isRight(last as T)) return last as T;
    } catch {
      // not the expected shape yet, such as while the scorer starts
    }
  }
  throw new Error(`${path} never gave the expected answer. Last: ${JSON.stringify(last)}`);
}

const pool = new SimplePool();
const send = (event: Event) => Promise.any(pool.publish([relayUrl], event));
const refused = (event: Event) => assert.rejects(Promise.all(pool.publish([relayUrl], event)));

const keys = { pledger: generateSecretKey(), first: generateSecretKey(), second: generateSecretKey(), next: generateSecretKey(), buyer: generateSecretKey() };
const pub = (name: keyof typeof keys) => getPublicKey(keys[name]);
const report = (key: Uint8Array, mills: number, at = now()) =>
  finalizeEvent(buildReportTemplate({ stationId: STATION.id, lat, lon, observedAt: at, createdAt: at, prices: [{ fuel: 'regular', mills, payment: 'credit' }] }), key);
const reporter = (name: keyof typeof keys, isRight: (r: ReporterView) => boolean) => eventually<ReporterView>(`/reporters/${pub(name)}`, isRight);
/** The station list comes back in no particular order */
const first = (stations: StationView[]) => stations.find((s) => s.id === STATION.id)!;
const regular = (stations: StationView[]) => first(stations).prices.find((p) => p.fuel === 'regular');
const BOX = '/stations?bbox=-90,38,-89,39';

async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  await run();
  console.log(`ok  ${name}`);
}

try {
  await mkdir(join(dir, 'relay'));
  await writeFile(join(dir, 'stations.ndjson'), [STATION, BLANK].map((s) => JSON.stringify(s) + '\n').join(''));
  await writeFile(join(dir, 'chargers.ndjson'), JSON.stringify(CHARGER) + '\n');
  await writeFile(join(dir, 'strfry.json'), JSON.stringify({
    db: `${join(dir, 'relay')}/`,
    dbParams: { mapsize: 1_073_741_824 },
    relay: {
      bind: '127.0.0.1', port: relayPort, nofiles: 0,
      writePolicy: { plugin: `SCORER_PUBKEY=${getPublicKey(scorerKey)} ${process.execPath} --jitless ${policy}` },
    },
  }));
  start('strfry', [`--config=${join(dir, 'strfry.json')}`, 'relay'], dir);
  let scorer = startScorer();

  await step('the scorer starts with no reports', () => eventually<{ reports: number }>('/health', (h) => h.reports === 0));

  await step('a pledge shows on its station', async () => {
    const at = now();
    await send(finalizeEvent(buildPledgeTemplate({ stationId: STATION.id, lat, lon, scorer: getPublicKey(scorerKey), fuel: null, sats: 21, createdAt: at, expiresAt: at + 86_400 }), keys.pledger));
    await eventually<StationView[]>(BOX, (s) => first(s).potSats === 21);
    await sleep(1100); // a pledge is for reports made after it, counted in whole seconds
  });

  await step('a pledge that names another server is refused', async () => {
    const { pubkey } = await eventually<{ pubkey: string }>('/scorer', () => true);
    assert.equal(pubkey, getPublicKey(scorerKey));
    const at = now();
    await refused(finalizeEvent(buildPledgeTemplate({ stationId: STATION.id, lat, lon, scorer: pub('next'), fuel: null, sats: 21, createdAt: at, expiresAt: at + 86_400 }), keys.pledger));
  });

  await step('a report sets the price, earns points and wins the pledge', async () => {
    await send(report(keys.first, 2999));
    await eventually<StationView[]>(BOX, (s) => regular(s)?.mills === 2999 && regular(s)?.status === 'reported' && first(s).potSats === 0);
    await reporter('first', (r) => r.points === 30);
    await eventually<ClaimView[]>(`/claims?pledger=${pub('pledger')}`, (c) => c.length === 1 && c[0]!.reporter === pub('first') && c[0]!.sats === 21 && c[0]!.status === 'unpaid');
  });

  await step('a payment request is on the relay for the other devices of the pledger', async () => {
    const [claim] = await eventually<ClaimView[]>(`/claims?pledger=${pub('pledger')}`, (c) => c.length === 1);
    const request = finalizeEvent({ kind: 9734, created_at: now(), content: '', tags: [['relays', relayUrl], ['amount', '21000'], ['p', claim!.reporter], ['e', claim!.id], ['k', '3663'], ['q', claim!.pledgeId]] }, keys.pledger);
    await send(request);
    const found = await pool.querySync([relayUrl], { kinds: [9734], authors: [pub('pledger')], '#q': [claim!.pledgeId] });
    assert.deepEqual(found.map((e) => e.id), [request.id]);
  });

  await step('a second person confirms it', async () => {
    await send(report(keys.second, 2999));
    await eventually<StationView[]>(BOX, (s) => regular(s)?.status === 'confirmed');
    await reporter('first', (r) => r.points === 35);
    await reporter('second', (r) => r.points === 3);
  });

  await step('a station without a name gets one when two people agree', async () => {
    const says = (key: Uint8Array, name: string) =>
      send(finalizeEvent(buildStationNameTemplate({ stationId: BLANK.id, lat: BLANK.lat, lon, name, evidence: { from: 'sign' }, createdAt: now() }), key));
    const isNamed = (source: StationView['nameSource'], name: string) =>
      eventually<StationView[]>(BOX, (all) => all.some((s) => s.id === BLANK.id && s.nameSource === source && s.name === name));
    await says(keys.second, 'Corner Fuel');
    await isNamed('driver', 'Corner Fuel');
    await says(keys.pledger, 'corner fuel');
    await isNamed('drivers', 'Corner Fuel');
    await reporter('second', (r) => r.points === 18);
  });

  await step('what a station has counts when two people agree', async () => {
    const say = (key: Uint8Array) =>
      send(finalizeEvent(buildFacilitiesTemplate({ stationId: STATION.id, lat, lon, facilities: { showers: true }, forOsm: true, createdAt: now() }), key));
    await say(keys.first);
    await eventually<StationView[]>(BOX, (s) => first(s).facilitySuggestions?.[0]?.facility === 'showers');
    await say(keys.second);
    await eventually<StationView[]>(`${BOX}&has=showers`, (s) => first(s).facilities?.showers === true);
  });

  await step('a receipt that differs from the pump sets the price and warns about the pump', async () => {
    const at = now();
    await send(finalizeEvent(buildReportTemplate({ stationId: STATION.id, lat, lon, observedAt: at, createdAt: at, prices: [{ fuel: 'premium', mills: 3099, payment: 'credit', evidence: 'receipt', pumpMills: 3899 }] }), keys.buyer));
    await eventually<StationView[]>(BOX, (s) => first(s).pumps[0]?.pumpMills === 3899 && first(s).prices.some((p) => p.fuel === 'premium' && p.evidence === 'receipt'));
  });

  await step('a charging price shows on its charger and earns points', async () => {
    const at = now();
    const cost = { unit: 'kwh', mills: 480, session: 0 } as const;
    await send(finalizeEvent(buildChargeReportTemplate({ chargerId: CHARGER.id, chargerName: CHARGER.name, lat, lon, speed: 'fast', cost, observedAt: at, createdAt: at }), keys.second));
    await eventually<ChargerView[]>('/chargers?bbox=-90,38,-89,39', (c) => c[0]!.reported[0]?.cost.unit === 'kwh');
    await reporter('second', (r) => r.points === 48);
  });

  await step('the results are on the relay, signed by the scorer', async () => {
    const found = await pool.querySync([relayUrl], { kinds: [3661, 3663, 33660] });
    assert.deepEqual([...new Set(found.map((e) => e.pubkey))], [getPublicKey(scorerKey)]);
    assert.deepEqual([...new Set(found.map((e) => e.kind))].sort((a, b) => a - b), [3661, 3663, 33660]);
  });

  await step('another app can ask the relay for what was reported at one place', async () => {
    const about = async (place: string) => (await pool.querySync([relayUrl], { kinds: [3660, 3666, 33660], '#i': [place] })).map((e) => e.kind);
    assert.deepEqual(new Set(await about(STATION.id.replace('/', ':'))), new Set([3660, 33660]));
    assert.deepEqual(await about(CHARGER.id), [3666]);
    assert.deepEqual(await about('osm:node:999'), []);
  });

  await step('the relay refuses old reports and points that are not from the scorer', async () => {
    await refused(report(keys.second, 1999, now() - 3600));
    const award = { pubkey: pub('second'), reportId: 'a'.repeat(64), stationId: STATION.id, fuel: 'regular', payment: 'credit', points: 999, reason: 'price_change' } as const;
    await refused(finalizeEvent(buildPointsTemplate(award, now(), 'v1'), keys.second));
  });

  await step('points and winnings move to a new key once both keys sign', async () => {
    const move = { from: pub('first'), to: pub('next') };
    await send(finalizeEvent(buildMoveTemplate({ ...move, signedBy: 'from' }, now()), keys.first));
    await send(finalizeEvent(buildMoveTemplate({ ...move, signedBy: 'to' }, now()), keys.next));
    await reporter('next', (r) => r.points === 35);
    await eventually<ClaimView[]>(`/claims?reporter=${pub('next')}`, (c) => c.length === 1);
  });

  await step('a report sent while the scorer is down counts when it is back, and nothing else has changed', async () => {
    await stop(scorer);
    await sleep(1100); // so this price is newer than the last one
    await send(report(keys.pledger, 3099));
    scorer = startScorer();
    await eventually<{ reports: number }>('/health', (h) => h.reports === 4);
    await eventually<StationView[]>(BOX, (s) => regular(s)?.mills === 3099);
    await reporter('next', (r) => r.points === 35);
    await reporter('second', (r) => r.points === 48);
    await eventually<object[]>('/station-names', (names) => names.length === 1);
    await eventually<object[]>('/station-facilities', (found) => found.length === 1);
  });

  await step('the example app in the developer guide publishes a price that counts', async () => {
    const publish = (name: keyof typeof keys, price: string, ...evidence: string[]) =>
      promisify(execFile)(process.execPath, [example, String(lat), String(lon), 'diesel', price, ...evidence], {
        env: { ...process.env, RELAY_URL: relayUrl, API_URL: api, NOSTR_SECRET_KEY: Buffer.from(keys[name]).toString('hex') },
      });
    await publish('buyer', '4.299', 'receipt');
    await publish('pledger', '4.29');
    await eventually<StationView[]>(BOX, (s) => first(s).prices.some((p) => p.fuel === 'diesel' && p.status === 'confirmed'));
  });
  console.log('All passed');
} catch (error) {
  console.error('FAILED', error);
  process.exitCode = 1;
} finally {
  pool.destroy();
  await Promise.all([...running].map(stop));
  await rm(dir, { recursive: true, force: true });
}
process.exit();
