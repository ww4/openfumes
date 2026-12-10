import { existsSync, readFileSync } from 'node:fs';
import type { Charger, ChargerId, StationId } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';

function readLines<T>(path: string): T[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
}

/** Read the file written by `tools/import-stations`. */
export function loadStations(path: string): Map<StationId, Station> {
  const stations = new Map(readLines<Station>(path).map((s) => [s.id, s]));
  if (stations.size === 0) throw new Error(`${path} has no stations`);
  return stations;
}

/** Read the list of electric chargers, or nothing when there is no such file. Gas prices work without it. */
export function loadChargers(path: string): Map<ChargerId, Charger> {
  return new Map(existsSync(path) ? readLines<Charger>(path).map((c) => [c.id, c]) : []);
}
