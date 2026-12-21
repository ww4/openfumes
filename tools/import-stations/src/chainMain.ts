import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChainStop } from '@openfumes/scoring';
import { chainStops, LISTS, type AtpFeature } from './chainStops.js';

// Builds data/chain-stops.ndjson: truck stops from the chains' own store lists, as All The Places collects them every
// week (https://www.alltheplaces.xyz, CC0). The scorer matches them to the station list when it starts. About 5 MB to
// download. Run it now and then; the stores change slowly.

const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
const runs = (process.env.ATP_URL ?? 'https://data.alltheplaces.xyz/runs/latest.json');
const agent = { 'user-agent': 'openfumes-import/0.1 (+https://openfumes.org)' };
/** Fewer than this means the download or its format is wrong */
const MIN_STOPS = 2_000;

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

await mkdir(dataDir, { recursive: true });
const output = join(dataDir, 'chain-stops.ndjson');
await writeFile(`${output}.tmp`, stops.map((s) => JSON.stringify(s) + '\n').join(''));
await rename(`${output}.tmp`, output);
console.log(`Wrote ${stops.length} truck stops to ${output}. Then: xz -9ek ${output}`);
