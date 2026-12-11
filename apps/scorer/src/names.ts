import { UNNAMED, type NameAward, type NameReport } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

/** Whether OpenStreetMap has neither a name nor a brand for a station. */
export function isUnnamed(station: Station): boolean {
  return station.name === UNNAMED && station.brand === null;
}

/** Name reports, and the points given for them. */
export class NameBook {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  has(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM names WHERE id = ?').get(id) !== undefined;
  }

  add(report: NameReport, event: Event, awards: NameAward[]): void {
    this.#db.transaction(() => {
      this.#db
        .prepare('INSERT INTO names (id, pubkey, station_id, created_at, after_move, json) SELECT ?, ?, ?, ?, coalesce(max(seq), 0), ? FROM moves')
        .run(report.id, report.pubkey, report.stationId, report.createdAt, JSON.stringify(event));
      const award = this.#db.prepare('INSERT INTO name_awards (pubkey, name_id, station_id, points, reason) VALUES (?, ?, ?, ?, ?)');
      for (const a of awards) award.run(a.pubkey, a.reportId, a.stationId, a.points, a.reason);
    })();
  }

  /** Every name report that counts, in the order it was scored, with the number of the last move before it. */
  all(): { afterMove: number; event: Event }[] {
    const rows = this.#db.prepare('SELECT after_move, json FROM names WHERE id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked) ORDER BY seq').all() as { after_move: number; json: string }[];
    return rows.map((r) => ({ afterMove: r.after_move, event: JSON.parse(r.json) as Event }));
  }
}
