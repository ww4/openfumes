import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toChargers, type AfdcStation } from './chargers.js';

// Builds data/chargers.ndjson from the US Department of Energy's list of public chargers. One download of about 290 MB.

const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
const url = new URL(process.env.AFDC_URL ?? 'https://developer.nlr.gov/api/alt-fuel-stations/v1.json');
// The demo key allows a few downloads an hour, which is enough for this.
for (const [name, value] of Object.entries({
  api_key: process.env.AFDC_API_KEY || 'DEMO_KEY', fuel_type: 'ELEC', country: 'US', access: 'public', status: 'E', limit: 'all',
})) url.searchParams.set(name, value);
/** Fewer than this means the download or its format is wrong */
const MIN_CHARGERS = 70_000;

console.log(`Downloading from ${url.host}`);
const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
if (!res.ok) throw new Error(`${url.host} answered ${res.status}`);
const { fuel_stations } = (await res.json()) as { fuel_stations: AfdcStation[] };
const chargers = toChargers(fuel_stations).sort((a, b) => (a.id < b.id ? -1 : 1));
if (chargers.length < MIN_CHARGERS) throw new Error(`Only ${chargers.length} chargers found, expected ${MIN_CHARGERS}`);

await mkdir(dataDir, { recursive: true });
const output = join(dataDir, 'chargers.ndjson');
await writeFile(`${output}.tmp`, chargers.map((c) => JSON.stringify(c) + '\n').join(''));
await rename(`${output}.tmp`, output);
console.log(`Wrote ${chargers.length} of ${fuel_stations.length} chargers to ${output}, ${chargers.filter((c) => c.price).length} with a price`);
