import { execFile } from 'node:child_process';
import { access, mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Station } from '@openfumes/scoring';
import { countryOf } from '@openfumes/protocol';
import { nextList } from './carry.js';
import { buildStations, readGeojson, type Osm } from './transform.js';

// Builds data/stations.ndjson from an OpenStreetMap extract that covers the United States and Canada.
// Needs curl, md5sum and osmium, and about 25 GB of free disk while it runs.
//
// With KEEP_EXTRACT=yes the extract stays, and the next run brings it up to date with the day's changes instead of
// downloading it again. That needs pyosmium-up-to-date. A list from an earlier run is not simply replaced: what it knew
// is carried over (carry.ts), and a new list that lost too many stations is refused.
//
// A server with little disk can take Canada from an extract of its own, CANADA_EXTRACT_URL, when OSM_EXTRACT_URL covers only
// the US. That one is not kept: once a week it is downloaded, the stations are taken out, and it is deleted again. A
// Canadian extract that fails never holds up the US.

const run = promisify(execFile);
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data/', import.meta.url));
// GWDG mirrors Geofabrik and is many times faster than its own server, but has only the continent-sized extract.
const url =
  process.env.OSM_EXTRACT_URL ??
  'https://ftp5.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/north-america-latest.osm.pbf';
const canadaUrl = process.env.CANADA_EXTRACT_URL;
const CANADA_EVERY_MS = 6.5 * 24 * 60 * 60 * 1000; // a bit less than a week, for a run that starts at about the same time
const keep = process.env.KEEP_EXTRACT === 'yes';

const pbf = join(dataDir, 'extract.osm.pbf');
const canadaPbf = join(dataDir, 'canada.osm.pbf');
/** The Canadian stations and borders, kept from one week to the next */
const canadaKept = join(dataDir, 'canada.geojsonl');
const output = join(dataDir, 'stations.ndjson');

const curl = ['-fsSL', '--retry', '5', '--retry-all-errors', '-A', 'openfumes-import/0.1'];
const partialOf = (file: string) => `${file}.part`;

/** The Last-Modified the server gives for the extract now, after redirects, or '' if it gives none. */
async function serverDate(url: string): Promise<string> {
  const { stdout } = await run('curl', [...curl, '-I', url]);
  return [...stdout.matchAll(/^last-modified:[ \t]*(.*?)\s*$/gim)].map((m) => m[1]).at(-1) ?? '';
}

/**
 * Download the extract, resuming a partial one, and check it against the published MD5. Geofabrik publishes a new
 * extract every day under the same name, so a partial download is resumed only while the server still has the same
 * file. Otherwise today's bytes would be appended to yesterday's, and the download would fail its MD5 every time.
 */
async function download(url: string, to: string): Promise<void> {
  console.log(`Downloading ${url}`);
  const partial = partialOf(to);
  // The server's date for the extract the partial download came from.
  const partialDate = `${partial}.date`;
  const date = await serverDate(url);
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
  await rename(partial, to);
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

const sizeOf = (file: string) => stat(file).then((s) => s.size, () => 0);

/** Stop before filling the disk. */
async function checkSpace(needed: number): Promise<void> {
  const { bavail, bsize } = await statfs(dataDir);
  const free = bavail * bsize;
  if (free < needed) throw new Error(`${dataDir} has ${(free / GB).toFixed(1)} GB free and this needs about ${Math.ceil(needed / GB)} GB. Nothing was changed.`);
}

await mkdir(dataDir, { recursive: true });
if (canadaUrl) await dropCanada(); // left by a run that was stopped halfway
// Present when it is kept, or when an earlier run downloaded the extract and then failed.
const downloaded = await access(pbf).then(() => true, () => false);
// Updating writes a new copy of the extract beside the old one. A partial download already holds part of the 25 GB: it is
// either resumed, or deleted, which frees its space.
await checkSpace(downloaded ? (await sizeOf(pbf)) + 2 * GB : 25 * GB - (await sizeOf(partialOf(pbf))));
if (!downloaded) await download(url, pbf);
else if (keep) await update();

/** Take the stations, service areas and borders out of an extract. */
async function filter(extract: string, to: string): Promise<void> {
  console.log(`Filtering stations, service areas and borders from ${extract}`);
  const filtered = `${to}.osm.pbf`;
  await run('osmium', ['tags-filter', '-O', '-o', filtered, extract, 'nwr/amenity=fuel', 'nwr/highway=services', 'r/ISO3166-2=US-*', 'r/ISO3166-2=CA-*']);
  await run('osmium', ['export', '-O', '-f', 'geojsonseq', '-x', 'print_record_separator=false', '-a', 'type,id', '-o', `${to}.tmp`, filtered]);
  await rm(filtered);
  await rename(`${to}.tmp`, to);
}
const read = async (geojson: string): Promise<Osm> => readGeojson((await readFile(geojson, 'utf8')).split('\n'));

/** Delete the Canadian extract, whole or in part. On a small disk it would take the space that updating the US needs. */
async function dropCanada(): Promise<void> {
  await Promise.all([canadaPbf, partialOf(canadaPbf)].map((f) => rm(f, { force: true })));
}

/** Canada from its own extract, or from what was kept of it less than a week ago. */
async function readCanada(from: string): Promise<Osm> {
  const age = await stat(canadaKept).then((s) => Date.now() - s.mtimeMs, () => Infinity);
  if (age < CANADA_EVERY_MS) return read(canadaKept);
  try {
    await checkSpace(9 * GB);
    await download(from, canadaPbf);
    await filter(canadaPbf, canadaKept);
  } finally {
    await dropCanada();
  }
  return read(canadaKept);
}

const geojson = join(dataDir, 'filtered.geojsonl');
await filter(pbf, geojson);
const osm = await read(geojson);
const us = buildStations(osm, 'US', console.log);
const canada = await (async () => {
  try {
    return buildStations(canadaUrl ? await readCanada(canadaUrl) : osm, 'CA', console.log);
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
})();
const readList = (path: string) => readFile(path, 'utf8').then((text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Station));
// On a server's first run, the list that came with the app is the one to carry over from.
const shipped = process.env.PREVIOUS_LIST ? await readList(process.env.PREVIOUS_LIST) : [];
const previous = await readList(output).catch((error: { code?: string }) => {
  if (error.code !== 'ENOENT') throw error;
  return shipped;
});
const stations = nextList({ previous, shipped, us, canada, now: Math.floor(Date.now() / 1000) }, (line) => console.error(line));

await writeFile(`${output}.tmp`, stations.map((s) => JSON.stringify(s) + '\n').join(''));
await rename(`${output}.tmp`, output);
await Promise.all([...(keep ? [] : [pbf]), geojson].map((f) => rm(f)));
const live = stations.filter((s) => s.gone === undefined);
const inCanada = live.filter((s) => countryOf(s) === 'CA').length;
const trucks = live.filter((s) => s.facilities?.trucks && !s.partOf).length;
const known = new Set(previous.map((s) => s.id));
const added = live.filter((s) => !known.has(s.id) && !s.was?.some((id) => known.has(id))).length;
const left = stations.length - live.length - previous.filter((s) => s.gone !== undefined).length;
console.log(`Wrote ${live.length} stations to ${output}, ${inCanada} of them in Canada and ${trucks} for trucks. ${added} new, ${left} gone since the last list.`);
