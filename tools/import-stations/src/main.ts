import { execFile } from 'node:child_process';
import { access, mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Station } from '@openfumes/scoring';
import { carryOver, checkShrink } from './carry.js';
import { buildStations } from './transform.js';

// Builds data/stations.ndjson from an OpenStreetMap extract that covers the United States.
// Needs curl, md5sum and osmium, and about 25 GB of free disk while it runs.
//
// With KEEP_EXTRACT=yes the extract stays, and the next run brings it up to date with the day's changes instead of
// downloading it again. That needs pyosmium-up-to-date. A list from an earlier run is not simply replaced: what it knew
// is carried over (carry.ts), and a new list that lost too many stations is refused.

const run = promisify(execFile);
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
// GWDG mirrors Geofabrik and is many times faster than its own server, but has only the continent-sized extract.
const url =
  process.env.OSM_EXTRACT_URL ??
  'https://ftp5.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/north-america-latest.osm.pbf';
const MIN_STATIONS = 100_000;
const keep = process.env.KEEP_EXTRACT === 'yes';

const pbf = join(dataDir, 'extract.osm.pbf');
const filtered = join(dataDir, 'filtered.osm.pbf');
const geojson = join(dataDir, 'filtered.geojsonl');
const output = join(dataDir, 'stations.ndjson');

const curl = ['-fsSL', '--retry', '5', '--retry-all-errors', '-A', 'openfumes-import/0.1'];
const partial = `${pbf}.part`;
// The server's date for the extract the partial download came from.
const partialDate = `${partial}.date`;

/** The Last-Modified the server gives for the extract now, after redirects, or '' if it gives none. */
async function serverDate(): Promise<string> {
  const { stdout } = await run('curl', [...curl, '-I', url]);
  return [...stdout.matchAll(/^last-modified:[ \t]*(.*?)\s*$/gim)].map((m) => m[1]).at(-1) ?? '';
}

/**
 * Download the extract, resuming a partial one, and check it against the published MD5. Geofabrik publishes a new
 * extract every day under the same name, so a partial download is resumed only while the server still has the same
 * file. Otherwise today's bytes would be appended to yesterday's, and the download would fail its MD5 every time.
 */
async function download(): Promise<void> {
  console.log(`Downloading ${url}`);
  const date = await serverDate();
  const kept = await readFile(partialDate, 'utf8').catch(() => '');
  if (!date || kept !== date) {
    if (await access(partial).then(() => true, () => false)) console.log('Starting again: the partial download is of an older extract');
    await rm(partial, { force: true });
    await writeFile(partialDate, date);
  }
  await run('curl', [...curl, '-C', '-', '-o', partial, url]);
  // Fetched after the download, so an extract published meanwhile fails the check instead of passing it.
  const { stdout: published } = await run('curl', [...curl, `${url}.md5`]);
  const { stdout: actual } = await run('md5sum', [partial]);
  if (actual.slice(0, 32) !== published.slice(0, 32)) {
    await rm(partial);
    throw new Error('The extract does not match its MD5 and was deleted. Run again to download it afresh.');
  }
  await rename(partial, pbf);
  await rm(partialDate, { force: true });
}

/**
 * Bring a kept extract up to date. Geofabrik's extracts name their own source of daily changes. The tool exits with 1
 * when it stopped before the newest change, to keep each run small, so it runs until it says 0.
 */
async function update(): Promise<void> {
  console.log(`Bringing ${pbf} up to date`);
  for (let round = 1; ; round++) {
    const done = await run('pyosmium-up-to-date', ['-v', pbf]).then(() => true, (error: { code?: number }) => {
      if (error.code === 1 && round < 30) return false;
      throw error;
    });
    if (done) return;
  }
}

const GB = 1024 ** 3;

/** Stop before filling the disk. Updating writes a new copy of the extract beside the old one. */
async function checkSpace(downloaded: boolean): Promise<void> {
  const { bavail, bsize } = await statfs(dataDir);
  const free = bavail * bsize;
  // A partial download already holds part of the 25 GB: it is either resumed, or deleted, which frees its space.
  const part = await stat(partial).then((s) => s.size, () => 0);
  const needed = downloaded ? (await stat(pbf)).size + 2 * GB : 25 * GB - part;
  if (free < needed) throw new Error(`${dataDir} has ${(free / GB).toFixed(1)} GB free and this needs about ${Math.ceil(needed / GB)} GB. Nothing was changed.`);
}

await mkdir(dataDir, { recursive: true });
// Present when it is kept, or when an earlier run downloaded the extract and then failed.
const downloaded = await access(pbf).then(() => true, () => false);
await checkSpace(downloaded);
if (!downloaded) await download();
else if (keep) await update();

console.log('Filtering stations, service areas and state borders');
await run('osmium', ['tags-filter', '-O', '-o', filtered, pbf, 'nwr/amenity=fuel', 'nwr/highway=services', 'r/ISO3166-2=US-*']);
await run('osmium', [
  'export', '-O', '-f', 'geojsonseq', '-x', 'print_record_separator=false', '-a', 'type,id', '-o', geojson, filtered,
]);
const built = buildStations((await readFile(geojson, 'utf8')).split('\n'), console.log);
if (built.length < MIN_STATIONS) throw new Error(`Only ${built.length} stations found, expected ${MIN_STATIONS}`);
const readList = (path: string) => readFile(path, 'utf8').then((text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Station));
// On a server's first run, the list that came with the app is the one to carry over from.
const missing = (error: { code?: string }) => {
  if (error.code !== 'ENOENT') throw error;
  return process.env.PREVIOUS_LIST ? readList(process.env.PREVIOUS_LIST) : [];
};
const previous = await readList(output).catch(missing);
checkShrink(previous, built);
const stations = carryOver(previous, built, Math.floor(Date.now() / 1000));

await writeFile(`${output}.tmp`, stations.map((s) => JSON.stringify(s) + '\n').join(''));
await rename(`${output}.tmp`, output);
await Promise.all([...(keep ? [] : [pbf]), filtered, geojson].map((f) => rm(f)));
const live = stations.filter((s) => s.gone === undefined);
const trucks = live.filter((s) => s.facilities?.trucks && !s.partOf).length;
const known = new Set(previous.map((s) => s.id));
const added = live.filter((s) => !known.has(s.id) && !s.was?.some((id) => known.has(id))).length;
const left = stations.length - live.length - previous.filter((s) => s.gone !== undefined).length;
console.log(`Wrote ${live.length} stations to ${output}, ${trucks} of them for trucks. ${added} new, ${left} gone since the last list.`);
