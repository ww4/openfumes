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
    CREATE TABLE IF NOT EXISTS claims (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      pledge_id TEXT NOT NULL UNIQUE REFERENCES pledges (id),
      report_id TEXT NOT NULL REFERENCES reports (id),
      pledger TEXT NOT NULL,
      reporter TEXT NOT NULL,
      station_id TEXT NOT NULL,
      sats INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      -- The reported price that won, and whether a second key had already reported the same
      fuel TEXT NOT NULL,
      payment TEXT NOT NULL,
      mills INTEGER NOT NULL,
      confirmed INTEGER NOT NULL,
      paid_at INTEGER,
      receipt_id TEXT
    );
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
  // Filled at every start from the operator's list. See blocked.ts
  db.exec('CREATE TEMP TABLE IF NOT EXISTS blocked (id TEXT PRIMARY KEY) WITHOUT ROWID');
  const columns = db.pragma('table_info(reports)') as { name: string }[];
  if (!columns.some((c) => c.name === 'anonymous')) db.exec('ALTER TABLE reports ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0');
  // A row for each automatic reward that was won, standing in for a pledge, names the list it came from.
  const pledgeColumns = db.pragma('table_info(pledges)') as { name: string }[];
  if (!pledgeColumns.some((c) => c.name === 'list')) db.exec('ALTER TABLE pledges ADD COLUMN list TEXT');
  return db;
}
