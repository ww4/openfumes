import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Open the scorer's database, creating tables that do not exist. */
export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    -- Every report that passed parsing, in the order it was scored
    CREATE TABLE IF NOT EXISTS reports (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pubkey TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reports_by_pubkey ON reports (pubkey);
    CREATE TABLE IF NOT EXISTS line_results (
      report_id TEXT NOT NULL REFERENCES reports (id),
      fuel TEXT NOT NULL,
      payment TEXT NOT NULL,
      accepted INTEGER NOT NULL,
      reason TEXT,
      PRIMARY KEY (report_id, fuel, payment)
    );
    CREATE TABLE IF NOT EXISTS awards (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      pubkey TEXT NOT NULL,
      report_id TEXT NOT NULL REFERENCES reports (id),
      station_id TEXT NOT NULL,
      fuel TEXT NOT NULL,
      payment TEXT NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS awards_by_pubkey ON awards (pubkey, seq);
    CREATE INDEX IF NOT EXISTS awards_by_station ON awards (station_id, fuel, payment);
    -- What drivers say unnamed stations are called, each scored after the move numbered after_move
    CREATE TABLE IF NOT EXISTS names (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pubkey TEXT NOT NULL,
      station_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      after_move INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS names_by_pubkey ON names (pubkey);
    CREATE TABLE IF NOT EXISTS name_awards (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      pubkey TEXT NOT NULL,
      name_id TEXT NOT NULL REFERENCES names (id),
      station_id TEXT NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL
    );
    -- What drivers say stations have, each taken in after the move numbered after_move
    CREATE TABLE IF NOT EXISTS facility_reports (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pubkey TEXT NOT NULL,
      station_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      after_move INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    -- Reports of what charging costs, each scored after the move numbered after_move
    CREATE TABLE IF NOT EXISTS charge_reports (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pubkey TEXT NOT NULL,
      charger_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      after_move INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS charge_reports_by_pubkey ON charge_reports (pubkey);
    CREATE TABLE IF NOT EXISTS charge_awards (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      pubkey TEXT NOT NULL,
      report_id TEXT NOT NULL REFERENCES charge_reports (id),
      charger_id TEXT NOT NULL,
      speed TEXT NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL
    );
    -- Pledges within the limits. A pledge past expires_at is expired, whatever its status says.
    CREATE TABLE IF NOT EXISTS pledges (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pubkey TEXT NOT NULL,
      station_id TEXT NOT NULL,
      fuel TEXT,
      sats INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'claimed', 'cancelled')),
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pledges_by_station ON pledges (status, station_id);
    CREATE INDEX IF NOT EXISTS pledges_by_pubkey ON pledges (pubkey);
    CREATE TABLE IF NOT EXISTS claims (${CLAIMS_COLUMNS});
    CREATE INDEX IF NOT EXISTS claims_by_pledger ON claims (pledger);
    CREATE INDEX IF NOT EXISTS claims_by_reporter ON claims (reporter);
    -- Halves of account moves, waiting for or matched with the other half
    CREATE TABLE IF NOT EXISTS move_halves (
      from_key TEXT NOT NULL,
      to_key TEXT NOT NULL,
      signed_by TEXT NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (from_key, to_key, signed_by)
    );
    -- Completed moves. Each happened after the report numbered after_report and before the next.
    CREATE TABLE IF NOT EXISTS moves (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      from_key TEXT NOT NULL UNIQUE,
      to_key TEXT NOT NULL,
      after_report INTEGER NOT NULL
    );
    -- Zap receipts that name a claim, kept until they can be checked
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      claim_id TEXT NOT NULL REFERENCES claims (id),
      json TEXT NOT NULL,
      checked INTEGER NOT NULL DEFAULT 0
    );
    -- Keys that sign one-time passes for anonymous reports, one for each month
    CREATE TABLE IF NOT EXISTS pass_keys (
      id TEXT PRIMARY KEY,
      spki TEXT NOT NULL,
      pkcs8 TEXT NOT NULL,
      valid_from INTEGER NOT NULL UNIQUE,
      valid_until INTEGER NOT NULL
    );
    -- Who lately asked for passes, and a hash of what they asked. It does not say which passes they got.
    CREATE TABLE IF NOT EXISTS pass_requests (
      pubkey TEXT NOT NULL,
      at INTEGER NOT NULL,
      count INTEGER NOT NULL,
      asked TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pass_requests_by_pubkey ON pass_requests (pubkey, at);
    CREATE TABLE IF NOT EXISTS reference (
      region TEXT NOT NULL,
      fuel TEXT NOT NULL,
      valid_from INTEGER NOT NULL,
      mills INTEGER NOT NULL,
      PRIMARY KEY (region, fuel, valid_from)
    );
  `);
  db.exec(`
    -- The newest event of each list with automatic rewards. owner is the key its author used when it came, after moves.
    CREATE TABLE IF NOT EXISTS bounty_lists (
      address TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      owner TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      stations INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bounty_lists_by_owner ON bounty_lists (owner);
    CREATE TABLE IF NOT EXISTS bounty_list_stations (
      address TEXT NOT NULL REFERENCES bounty_lists (address) ON DELETE CASCADE,
      station_id TEXT NOT NULL,
      PRIMARY KEY (address, station_id)
    );
    CREATE INDEX IF NOT EXISTS bounty_list_stations_by_station ON bounty_list_stations (station_id);
  `);
  db.exec(`
    -- The last good day of a government's prices, as it gave them. Not reports, and in no export. See official.ts
    CREATE TABLE IF NOT EXISTS official_prices (id INTEGER PRIMARY KEY CHECK (id = 1), date TEXT NOT NULL, json TEXT NOT NULL);
    -- Every day there was one, and from when it counted for rewards from watch lists
    CREATE TABLE IF NOT EXISTS official_days (date TEXT PRIMARY KEY, counts_from INTEGER NOT NULL) WITHOUT ROWID;
    -- Which stations had an official price, from one of those days to another without a gap
    CREATE TABLE IF NOT EXISTS official_runs (station_id TEXT NOT NULL, first_date TEXT NOT NULL, last_date TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS official_runs_by_station ON official_runs (station_id, last_date);
  `);
  // Filled at every start from the operator's list. See blocked.ts
  db.exec('CREATE TEMP TABLE IF NOT EXISTS blocked (id TEXT PRIMARY KEY) WITHOUT ROWID');
  const columns = db.pragma('table_info(reports)') as { name: string }[];
  if (!columns.some((c) => c.name === 'anonymous')) db.exec('ALTER TABLE reports ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0');
  // A row for each automatic reward that was won, standing in for a pledge, names the list it came from.
  const pledgeColumns = db.pragma('table_info(pledges)') as { name: string }[];
  if (!pledgeColumns.some((c) => c.name === 'list')) db.exec('ALTER TABLE pledges ADD COLUMN list TEXT');
  const pledgeColumnsNow = db.pragma('table_info(pledges)') as { name: string }[];
  if (!pledgeColumnsNow.some((c) => c.name === 'facility')) db.exec('ALTER TABLE pledges ADD COLUMN facility TEXT');
  chargesInOrder(db);
  claimsWithoutPriceOnly(db);
  const claimColumns = db.pragma('table_info(claims)') as { name: string }[];
  if (!claimColumns.some((c) => c.name === 'paid_sats')) db.exec('ALTER TABLE claims ADD COLUMN paid_sats INTEGER');
  return db;
}

/**
 * What a person earns for charging prices also depends on their gas prices, so a replay has to know which came first.
 * Reports from before this was kept go by their dates, but never before the last move that they came after.
 */
function chargesInOrder(db: Db): void {
  const columns = db.pragma('table_info(charge_reports)') as { name: string }[];
  if (columns.some((c) => c.name === 'after_report')) return;
  db.transaction(() => {
    db.exec(`
      ALTER TABLE charge_reports ADD COLUMN after_report INTEGER NOT NULL DEFAULT 0;
      -- Where the charger was, since the list of chargers changes
      ALTER TABLE charge_reports ADD COLUMN lat REAL;
      ALTER TABLE charge_reports ADD COLUMN lon REAL;
      UPDATE charge_reports SET after_report = max(
        (SELECT coalesce(max(seq), 0) FROM reports r WHERE r.created_at <= charge_reports.created_at),
        (SELECT coalesce(max(after_report), 0) FROM moves m WHERE m.seq <= charge_reports.after_move)
      )`);
  })();
}

/**
 * Claims are won by a price report, or by an answer (kind 3667) that settles a question a pledge was for. An answer is
 * not in the reports table and has no price, so report_id has no foreign key and the price columns may be empty.
 */
const CLAIMS_COLUMNS = `
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pledge_id TEXT NOT NULL UNIQUE REFERENCES pledges (id),
      -- A price report (reports.id), or the answer that settled a facility (facility_reports.id)
      report_id TEXT NOT NULL,
      pledger TEXT NOT NULL,
      reporter TEXT NOT NULL,
      station_id TEXT NOT NULL,
      sats INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      -- The reported price that won, and whether a second key had already reported the same. Empty for a facility.
      fuel TEXT,
      payment TEXT,
      mills INTEGER,
      confirmed INTEGER NOT NULL,
      paid_at INTEGER,
      receipt_id TEXT,
      -- What the receipt's invoice was for, which is more than sats when a reward was rounded up. Empty until paid
      paid_sats INTEGER,
      -- For a pledge with a facility: which one was settled, and whether the station has it (1) or not (0)
      settled TEXT,
      settled_has INTEGER
    `;

/** Rebuild a claims table from before claims could be won by an answer, keeping every row and its seq. */
function claimsWithoutPriceOnly(db: Db): void {
  const columns = db.pragma('table_info(claims)') as { name: string }[];
  if (columns.some((c) => c.name === 'settled')) return;
  // The way SQLite's documentation gives for changing a table's constraints: foreign keys off, outside a transaction.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`CREATE TABLE claims_new (${CLAIMS_COLUMNS})`);
      db.exec(`INSERT INTO claims_new (seq, id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, fuel, payment, mills, confirmed, paid_at, receipt_id)
        SELECT seq, id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, fuel, payment, mills, confirmed, paid_at, receipt_id FROM claims`);
      db.exec('DROP TABLE claims');
      db.exec('ALTER TABLE claims_new RENAME TO claims');
      db.exec('CREATE INDEX IF NOT EXISTS claims_by_pledger ON claims (pledger)');
      db.exec('CREATE INDEX IF NOT EXISTS claims_by_reporter ON claims (reporter)');
      const broken = db.pragma('foreign_key_check') as unknown[];
      if (broken.length > 0) throw new Error(`Rebuilding claims broke ${broken.length} references`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
