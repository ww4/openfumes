import type { FacilityReport } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

/** What drivers said stations have. */
export class FacilityBook {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  has(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM facility_reports WHERE id = ?').get(id) !== undefined;
  }

  add(report: FacilityReport, event: Event): void {
    this.#db
      .prepare('INSERT INTO facility_reports (id, pubkey, station_id, created_at, after_move, json) SELECT ?, ?, ?, ?, coalesce(max(seq), 0), ? FROM moves')
      .run(report.id, report.pubkey, report.stationId, report.createdAt, JSON.stringify(event));
  }

  /** Every report in the order it was taken in, with the number of the last move before it. */
  all(): { afterMove: number; event: Event }[] {
    const rows = this.#db.prepare('SELECT after_move, json FROM facility_reports WHERE id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked) ORDER BY seq').all() as { after_move: number; json: string }[];
    return rows.map((r) => ({ afterMove: r.after_move, event: JSON.parse(r.json) as Event }));
  }
}
