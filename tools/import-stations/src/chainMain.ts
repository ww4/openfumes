import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pricedStoreProblem, type ChainStop, type PricedStore } from '@openfumes/scoring';
import { MAVERIK_SITEMAP, PRICED_LISTS, pricedStores } from './pricedStores.js';
import { chainStops, LISTS, type AtpFeature } from './chainStops.js';

// Builds data/chain-stops.ndjson, and data/price-pages.ndjson with the stores of other chains that post their prices
// online (docs/price-pages.md). The first has truck stops from the chains' own store lists, as All The Places collects them every
// week (https://www.alltheplaces.xyz, CC0). The scorer matches them to the station list when it starts. About 5 MB to
// download. Run it now and then; the stores change slowly.

const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
const runs = (process.env.ATP_URL ?? 'https://data.alltheplaces.xyz/runs/latest.json');
const agent = { 'user-agent': 'openfumes-import/0.1 (+https://openfumes.org)' };
/** Fewer than this means the download or its format is wrong */
const MIN_STOPS = 2_000;
const MIN_PRICED = 12_000;

async function get(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: agent, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const text = await res.text();
  // A list that could not be collected that week is an empty file. Going on would drop that chain without a word.
  if (!text) throw new Error(`${url} is empty. Set ATP_URL to the latest.json of an earlier run.`);
  return JSON.parse(text);
}

const { run_id: run, output_url: zip } = (await get(runs)) as { run_id: string; output_url: string };
const base = zip.replace(/\/output\.zip$/, '/output');
console.log(`All The Places run ${run}`);
const stops: ChainStop[] = [];
for (const list of LISTS) {
  const { features } = (await get(`${base}/${list.list}.geojson`)) as { features: AtpFeature[] };
  const found = chainStops(list, features);
  console.log(`${list.list}: ${found.length} truck stops of ${features.length} stores`);
  stops.push(...found);
}
if (stops.length < MIN_STOPS) throw new Error(`Only ${stops.length} truck stops found, expected ${MIN_STOPS}`);

// Stores looked up by hand come first, then stations whose chain's page addresses no open list has (docs/price-pages.md).
const priced: PricedStore[] = [];
for (const name of ['price-pages.seed.json', 'station-pages.seed.json']) {
  const entries = JSON.parse(await readFile(new URL(`../../../data/${name}`, import.meta.url), 'utf8')) as PricedStore[];
  for (const store of entries) {
    const problem = pricedStoreProblem(store);
    if (problem) throw new Error(`${name}: ${problem}, in ${JSON.stringify(store)}`);
  }
  priced.push(...entries);
}
// Maverik publishes the addresses of its store pages for search engines. The store list has only the street addresses.
const answer = await fetch(MAVERIK_SITEMAP, { headers: agent, signal: AbortSignal.timeout(60_000) });
if (!answer.ok) throw new Error(`${MAVERIK_SITEMAP} answered ${answer.status}`);
const sitemap = await answer.text();
for (const list of PRICED_LISTS) {
  const { features } = (await get(`${base}/${list}.geojson`)) as { features: AtpFeature[] };
  const found = pricedStores(list, features, sitemap);
  console.log(`${list}: ${found.length} stores with a page for their prices`);
  priced.push(...found);
}
if (priced.length < MIN_PRICED) throw new Error(`Only ${priced.length} stores with prices online found, expected ${MIN_PRICED}`);

await mkdir(dataDir, { recursive: true });
async function save(name: string, lines: readonly object[]): Promise<void> {
  const output = join(dataDir, name);
  await writeFile(`${output}.tmp`, lines.map((l) => JSON.stringify(l) + '\n').join(''));
  await rename(`${output}.tmp`, output);
  console.log(`Wrote ${lines.length} lines to ${output}. Then: xz -9ek -f ${output}`);
}
await save('chain-stops.ndjson', stops);
await save('price-pages.ndjson', priced);
