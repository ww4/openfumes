import { existsSync, readFileSync } from 'node:fs';
import type { Db } from './db.js';
import { countryOf, isCountry, type Charger, type ChargerId, type StationId } from '@openfumes/protocol';
import { addChainStops, addPricePages, type ChainStop, type PricedStore, type Station } from '@openfumes/scoring';

function readLines<T>(path: string): T[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
}

/** Read the file written by `tools/import-stations`. */
export function loadStations(path: string): Map<StationId, Station> {
  const stations = new Map(readLines<Station>(path).map((s) => [s.id, s]));
  if (stations.size === 0) throw new Error(`${path} has no stations`);
  // Without its currency and unit, no price there could be judged or shown.
  for (const s of stations.values()) if (!isCountry(countryOf(s))) throw new Error(`${path}: ${s.id} is in ${s.country}, a country this version does not know`);
  return stations;
}

/** Read the list of electric chargers, or nothing when there is no such file. Gas prices work without it. */
export function loadChargers(path: string): Map<ChargerId, Charger> {
  return new Map(existsSync(path) ? readLines<Charger>(path).map((c) => [c.id, c]) : []);
}

/** The store lists are of stores in the US, so none of them is a station across the border, however near. */
const inUs = (stations: ReadonlyMap<StationId, Station>): Map<StationId, Station> => new Map([...stations].filter(([, s]) => countryOf(s) === 'US'));

/**
 * Add the truck stops from the chains' store lists (`tools/import-stations`, `pnpm chain`). Without the file, the
 * stations stay as they are.
 */
export function withChainStops(stations: Map<StationId, Station>, path: string): Map<StationId, Station> {
  if (!existsSync(path)) return stations;
  const { stations: all, attached, added } = addChainStops(inUs(stations), readLines<ChainStop>(path));
  console.log(`Chain store lists: ${attached} stations marked as truck stops, ${added} truck stops added that OpenStreetMap does not have`);
  return new Map([...all, ...stations].map(([id, s]) => [id, all.get(id) ?? s]));
}

/** Link stations to where their owner posts their prices, from `price-pages.ndjson`. Without the file, only truck stops have such links. */
export function withPricePages(stations: Map<StationId, Station>, path: string): Map<StationId, Station> {
  if (!existsSync(path)) return stations;
  const { stations: all, linked } = addPricePages(inUs(stations), readLines<PricedStore>(path));
  console.log(`Price pages: ${linked} more stations link to their chain's own prices`);
  return new Map([...all, ...stations].map(([id, s]) => [id, all.get(id) ?? s]));
}

/** The id each station had before it was redrawn, to the id it has now. */
export function renamesOf(stations: ReadonlyMap<StationId, Station>): Map<StationId, StationId> {
  return new Map([...stations.values()].flatMap((s) => (s.was ?? []).map((old): [StationId, StationId] => [old, s.id])));
}

/** Rows filed under a station's old id move to its new one, so that pledges and claims follow the station. */
export function moveStations(db: Db, renamed: ReadonlyMap<StationId, StationId>): void {
  if (renamed.size === 0) return;
  const tables = ['awards', 'names', 'name_awards', 'facility_reports', 'pledges', 'claims', 'official_runs'];
  db.transaction(() => {
    for (const table of tables) {
      const move = db.prepare(`UPDATE ${table} SET station_id = ? WHERE station_id = ?`);
      for (const [old, now] of renamed) move.run(now, old);
    }
  })();
}
