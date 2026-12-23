import { MAX_RATE_AGE_S, type ExchangeRate } from '@openfumes/protocol';
import type { Db } from './db.js';

// What a US dollar is in Canadian dollars, for putting prices on both sides of the border in order. It never has a part in
// scoring: no report is accepted, no price confirmed and no point given because of it, so a replay does not need it.

/** The Bank of Canada's daily average, which it lets anyone use with attribution: https://www.bankofcanada.ca/terms/ */
export function parseRate(json: unknown): ExchangeRate {
  const [newest] = (json as { observations?: { d?: string; FXUSDCAD?: { v?: string } }[] }).observations ?? [];
  const usdCad = Number(newest?.FXUSDCAD?.v);
  const date = newest?.d ?? '';
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !(usdCad > 0.5 && usdCad < 3)) throw new Error('The exchange rate makes no sense');
  return { usdCad, date };
}

export async function fetchRate(url: string, fetchFn: typeof fetch = fetch): Promise<ExchangeRate> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`The Bank of Canada answered ${res.status}`);
  return parseRate(await res.json());
}

/** The last good rate, kept in the database so that a restart without the bank still has it. */
export class RateBook {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number) {
    this.#db = db;
    this.#now = now;
    db.exec('CREATE TABLE IF NOT EXISTS exchange_rate (id INTEGER PRIMARY KEY CHECK (id = 1), usd_cad REAL NOT NULL, date TEXT NOT NULL)');
  }

  /** An older rate than the one kept changes nothing. */
  save({ usdCad, date }: ExchangeRate): void {
    this.#db
      .prepare('INSERT INTO exchange_rate (id, usd_cad, date) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET usd_cad = excluded.usd_cad, date = excluded.date WHERE excluded.date >= exchange_rate.date')
      .run(usdCad, date);
  }

  /** The rate to compare with, or null when there is none or it is too old to go by. */
  current(): ExchangeRate | null {
    const row = this.#db.prepare('SELECT usd_cad AS usdCad, date FROM exchange_rate').get() as ExchangeRate | undefined;
    return row && this.#now() - Date.parse(`${row.date}T00:00:00Z`) / 1000 <= MAX_RATE_AGE_S ? row : null;
  }
}
