import { existsSync, readFileSync } from 'node:fs';
import { isStationId, type StationId } from '@openfumes/protocol';

/** Where the hint that a station may be a truck stop comes from */
export const TRUCK_HINTS = ['osm_score', 'atp', 'natsn_lead'] as const;
export type TruckHint = (typeof TRUCK_HINTS)[number];

/** A station that may be a truck stop, for asking drivers nearby whether semis can fill up there */
export interface TruckQuestion {
  /** Higher first */
  priority: number;
  sources: TruckHint[];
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
    let row: { station?: unknown; priority?: unknown; sources?: unknown };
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
    questions.set(station, {
      priority: Math.max(priority, before?.priority ?? -Infinity),
      sources: [...new Set([...(before?.sources ?? []), ...sources])],
    });
  }
  return questions;
}
