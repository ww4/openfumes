import type { ChargePoints, Charger, ChargerId, ChargeReport } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

/** Whether a report is about a charger in the list that has that speed. */
export function isReportable(chargers: ReadonlyMap<ChargerId, Charger>, { chargerId, speed }: ChargeReport): boolean {
  return chargers.get(chargerId)?.ports.some((p) => p.fast === (speed === 'fast')) ?? false;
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

  add(report: ChargeReport, event: Event, awards: ChargePoints[]): void {
    this.#db.transaction(() => {
      this.#db
        .prepare('INSERT INTO charge_reports (id, pubkey, charger_id, created_at, after_move, json) SELECT ?, ?, ?, ?, coalesce(max(seq), 0), ? FROM moves')
        .run(report.id, report.pubkey, report.chargerId, report.createdAt, JSON.stringify(event));
      const award = this.#db.prepare('INSERT INTO charge_awards (pubkey, report_id, charger_id, speed, points, reason) VALUES (?, ?, ?, ?, ?, ?)');
      for (const a of awards) award.run(a.pubkey, a.reportId, a.chargerId, a.speed, a.points, a.reason);
    })();
  }

  /** Every accepted report in the order it was scored, with the number of the last move before it. */
  all(): { afterMove: number; event: Event }[] {
    const rows = this.#db.prepare('SELECT after_move, json FROM charge_reports WHERE id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked) ORDER BY seq').all() as { after_move: number; json: string }[];
    return rows.map((r) => ({ afterMove: r.after_move, event: JSON.parse(r.json) as Event }));
  }
}
