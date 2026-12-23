import type { ChargePoints, Charger, ChargeReport } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

/** Whether a charger has the speed that a report is about. */
export function isReportable(charger: Charger, { speed }: ChargeReport): boolean {
  return charger.ports.some((p) => p.fast === (speed === 'fast'));
}

export interface StoredCharge {
  afterMove: number;
  afterReport: number;
  /** Where the charger was, or null for a report from before that was kept */
  at: { lat: number; lon: number } | null;
  event: Event;
}

/** Accepted reports of charging prices, and the points given for them. */
export class ChargeBook {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  has(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM charge_reports WHERE id = ?').get(id) !== undefined;
  }

  /** `at` is where the charger is */
  add(report: ChargeReport, event: Event, awards: ChargePoints[], at: { lat: number; lon: number }): void {
    this.#db.transaction(() => {
      this.#db
        .prepare('INSERT INTO charge_reports (id, pubkey, charger_id, created_at, after_move, json, lat, lon, after_report) SELECT ?, ?, ?, ?, coalesce(max(seq), 0), ?, ?, ?, (SELECT coalesce(max(seq), 0) FROM reports) FROM moves')
        .run(report.id, report.pubkey, report.chargerId, report.createdAt, JSON.stringify(event), at.lat, at.lon);
      const award = this.#db.prepare('INSERT INTO charge_awards (pubkey, report_id, charger_id, speed, points, reason) VALUES (?, ?, ?, ?, ?, ?)');
      for (const a of awards) award.run(a.pubkey, a.reportId, a.chargerId, a.speed, a.points, a.reason);
    })();
  }

  /** Every accepted report in the order it was scored, with the numbers of the last move and the last gas price report before it. */
  all(): StoredCharge[] {
    const rows = this.#db.prepare('SELECT after_move, after_report, lat, lon, json FROM charge_reports WHERE id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked) ORDER BY seq').all() as { after_move: number; after_report: number; lat: number | null; lon: number | null; json: string }[];
    return rows.map((r) => ({ afterMove: r.after_move, afterReport: r.after_report, at: r.lat !== null && r.lon !== null ? { lat: r.lat, lon: r.lon } : null, event: JSON.parse(r.json) as Event }));
  }
}
