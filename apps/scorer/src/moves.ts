import type { MoveHalf } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

export interface Move {
  seq: number;
  from: string;
  to: string;
  /** The number of the last report scored before it */
  afterReport: number;
}

/** Account moves, and the halves of them that have arrived so far. */
export class MoveBook {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Keep one half. True when both halves are now here. */
  keep(half: MoveHalf, event: Event): boolean {
    this.#db
      .prepare('INSERT OR IGNORE INTO move_halves (from_key, to_key, signed_by, json) VALUES (?, ?, ?, ?)')
      .run(half.from, half.to, half.signedBy, JSON.stringify(event));
    return this.#db.prepare('SELECT count(*) FROM move_halves WHERE from_key = ? AND to_key = ?').pluck().get(half.from, half.to) === 2;
  }

  /** Record a completed move and put everything the old key has under the new one. Reports keep their signed event. */
  complete(from: string, to: string): void {
    this.#db.transaction(() => {
      this.#db
        .prepare('INSERT INTO moves (from_key, to_key, after_report) SELECT ?, ?, coalesce(max(seq), 0) FROM reports')
        .run(from, to);
      for (const [table, column] of [
        ['reports', 'pubkey'], ['awards', 'pubkey'], ['pledges', 'pubkey'], ['claims', 'pledger'], ['claims', 'reporter'], ['names', 'pubkey'],
        ['name_awards', 'pubkey'], ['charge_reports', 'pubkey'], ['charge_awards', 'pubkey'], ['facility_reports', 'pubkey'], ['bounty_lists', 'owner'],
      ]) this.#db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
    })();
  }

  /** Every move, in the order they happened. */
  all(): Move[] {
    const rows = this.#db.prepare('SELECT seq, from_key, to_key, after_report FROM moves ORDER BY seq').all() as { seq: number; from_key: string; to_key: string; after_report: number }[];
    return rows.map((r) => ({ seq: r.seq, from: r.from_key, to: r.to_key, afterReport: r.after_report }));
  }
}
