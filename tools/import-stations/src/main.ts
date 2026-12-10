import { execFile } from 'node:child_process';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { STATE_REGION } from './regions.js';
import { groupByState, mergeStations, readGeojson, toStations } from './transform.js';

// Builds data/stations.ndjson from an OpenStreetMap extract that covers the United States.
// Needs curl, md5sum and osmium, and about 25 GB of free disk while it runs.

const run = promisify(execFile);
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
// GWDG mirrors Geofabrik and is many times faster than its own server, but has only the continent-sized extract.
const url =
  process.env.OSM_EXTRACT_URL ??
  'https://ftp5.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/north-america-latest.osm.pbf';
const MIN_STATIONS = 100_000;

const pbf = join(dataDir, 'extract.osm.pbf');
const filtered = join(dataDir, 'filtered.osm.pbf');
const geojson = join(dataDir, 'filtered.geojsonl');
const output = join(dataDir, 'stations.ndjson');

/** Download the extract, resuming a partial one, and check it against the published MD5. */
async function download(): Promise<void> {
  const curl = ['-fsSL', '--retry', '5', '--retry-all-errors', '-A', 'openfumes-import/0.1'];
  console.log(`Downloading ${url}`);
  const { stdout: published } = await run('curl', [...curl, `${url}.md5`]);
  const partial = `${pbf}.part`;
  await run('curl', [...curl, '-C', '-', '-o', partial, url]);
  const { stdout: actual } = await run('md5sum', [partial]);
  if (actual.slice(0, 32) !== published.slice(0, 32)) {
    await rm(partial);
    throw new Error('The extract does not match its MD5 and was deleted. Run again to download it afresh.');
  }
  await rename(partial, pbf);
}

await mkdir(dataDir, { recursive: true });
// Present only when an earlier run downloaded the extract and then failed.
const downloaded = await access(pbf).then(() => true, () => false);
if (!downloaded) await download();

console.log('Filtering stations and state borders');
await run('osmium', ['tags-filter', '-O', '-o', filtered, pbf, 'nwr/amenity=fuel', 'r/ISO3166-2=US-*']);
await run('osmium', [
  'export', '-O', '-f', 'geojsonseq', '-x', 'print_record_separator=false', '-a', 'type,id', '-o', geojson, filtered,
]);
const byState = groupByState(readGeojson((await readFile(geojson, 'utf8')).split('\n')));

const lists = Object.entries(STATE_REGION).sort().map(([state, region]) => {
  const stations = toStations({ elements: byState.get(state) }, region);
  console.log(`${state} ${region} ${stations.length}`);
  if (stations.length === 0) throw new Error(`No stations found for ${state}`);
  return stations;
});
const stations = mergeStations(lists);
if (stations.length < MIN_STATIONS) throw new Error(`Only ${stations.length} stations found, expected ${MIN_STATIONS}`);

await writeFile(`${output}.tmp`, stations.map((s) => JSON.stringify(s) + '\n').join(''));
await rename(`${output}.tmp`, output);
await Promise.all([pbf, filtered, geojson].map((f) => rm(f)));
console.log(`Wrote ${stations.length} stations to ${output}`);
