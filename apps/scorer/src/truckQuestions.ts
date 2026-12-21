import { existsSync, readFileSync } from 'node:fs';
import { isStationId, type StationId } from '@openfumes/protocol';
import { isUnnamedStation, type Station } from '@openfumes/scoring';

/** Where the hint that a station may be a truck stop comes from */
export const TRUCK_HINTS = ['osm_score', 'atp', 'natsn_lead'] as const;
export type TruckHint = (typeof TRUCK_HINTS)[number];

/** A station that may be a truck stop, for asking drivers nearby whether semis can fill up there */
export interface TruckQuestion {
  /** Higher first */
  priority: number;
  sources: TruckHint[];
  /** The name a store list (All The Places, CC0) gives the station, and whose list it is */
  listedAs?: { name: string; from: string };
}

/** Give stations that OpenStreetMap has no name for the name their store list has, where they have none from a chain's list already. */
export function withListedNames(stations: Map<StationId, Station>, questions: ReadonlyMap<StationId, TruckQuestion>): number {
  let named = 0;
  for (const [id, { listedAs }] of questions) {
    const station = stations.get(id);
    if (!listedAs || !station || station.listedAs || !isUnnamedStation(station)) continue;
    stations.set(id, { ...station, listedAs });
    named++;
  }
  return named;
}

/**
 * Read the list of stations that may be truck stops: one JSON object a line, `{"station": "osm:way/1", "priority": 12,
 * "sources": ["osm_score", "atp"]}`. It is made apart from the app, from what is around stations on OpenStreetMap and from
 * brands' and networks' store lists (see docs/truck-stops.md). Without the file there are no questions. Lines that do not
 * make sense are skipped, and an old station id becomes the one it has now.
 */
export function loadTruckQuestions(path: string, renamed: ReadonlyMap<StationId, StationId> = new Map()): Map<StationId, TruckQuestion> {
  const questions = new Map<StationId, TruckQuestion>();
  if (!existsSync(path)) return questions;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let row: { station?: unknown; priority?: unknown; sources?: unknown; name?: unknown; from?: unknown };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      continue;
    }
    if (typeof row.station !== 'string' || !isStationId(row.station)) continue;
    const station = renamed.get(row.station) ?? row.station;
    const priority = typeof row.priority === 'number' && Number.isFinite(row.priority) ? row.priority : 0;
    const sources = Array.isArray(row.sources) ? row.sources.filter((s): s is TruckHint => (TRUCK_HINTS as readonly unknown[]).includes(s)) : [];
    const before = questions.get(station);
    const listedAs = typeof row.name === 'string' && row.name.trim() && typeof row.from === 'string' && row.from.trim()
      ? { name: row.name.trim().slice(0, 100), from: row.from.trim().slice(0, 60) } : before?.listedAs;
    questions.set(station, {
      priority: Math.max(priority, before?.priority ?? -Infinity),
      sources: [...new Set([...(before?.sources ?? []), ...sources])],
      ...(listedAs && { listedAs }),
    });
  }
  return questions;
}
