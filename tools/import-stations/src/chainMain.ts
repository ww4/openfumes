import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChainStop } from '@openfumes/scoring';
import { chainStops, LISTS, samsClubFuel, type AtpFeature } from './chainStops.js';

// Builds data/chain-stops.ndjson, and data/price-pages.ndjson with the stores of other chains that post their prices
// online (docs/price-pages.md). The first has truck stops from the chains' own store lists, as All The Places collects them every
// week (https://www.alltheplaces.xyz, CC0). The scorer matches them to the station list when it starts. About 5 MB to
// download. Run it now and then; the stores change slowly.

const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
const runs = (process.env.ATP_URL ?? 'https://data.alltheplaces.xyz/runs/latest.json');
const agent = { 'user-agent': 'openfumes-import/0.1 (+https://openfumes.org)' };
/** Fewer than this means the download or its format is wrong */
const MIN_STOPS = 2_000;
const MIN_CLUBS = 400;

async function get(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: agent, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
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

const clubs = samsClubFuel(((await get(`${base}/sams_club.geojson`)) as { features: AtpFeature[] }).features);
if (clubs.length < MIN_CLUBS) throw new Error(`Only ${clubs.length} Sam's Club gas stations found, expected ${MIN_CLUBS}`);

await mkdir(dataDir, { recursive: true });
async function save(name: string, lines: readonly object[]): Promise<void> {
  const output = join(dataDir, name);
  await writeFile(`${output}.tmp`, lines.map((l) => JSON.stringify(l) + '\n').join(''));
  await rename(`${output}.tmp`, output);
  console.log(`Wrote ${lines.length} lines to ${output}. Then: xz -9ek -f ${output}`);
}
await save('chain-stops.ndjson', stops);
await save('price-pages.ndjson', clubs);
