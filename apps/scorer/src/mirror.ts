import { OLD_KINDS } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';
import { Relay } from './nostr.js';

// Copies what people sent to public relays, so that it outlives this server. Everything in it is signed by its author and
// already public. What the scorer publishes is left out, because anyone can work it out again from the rest.

/** Time for whoever runs the server to block something before it is copied, since a copy cannot be taken back */
export const MIRROR_DELAY_S = 86_400;
/** How much goes to one relay in one go. Public relays limit how fast events may come. */
const BATCH = 200;
const PAUSE_MS = 250;
/** How many copies to look for at once, to see that a relay keeps them */
const SAMPLE = 50;
const TIMEOUT_MS = 10_000;

export interface MirrorState {
  relay: string;
  /** Events the relay has taken and not lost since, as far as known */
  copied: number;
  /** Events it does not want */
  refused: number;
  waiting: number;
}

/** A refusal that will be the same next time. Others, such as a limit or an error, are tried again. */
const isFinal = (reason: string) => /^(blocked|invalid|restricted|pow|auth-required):/.test(reason);
const COUNTS = 'id NOT IN (SELECT id FROM blocked) AND pubkey NOT IN (SELECT id FROM blocked)';

export class Mirror {
  readonly #db: Db;
  readonly #relays: string[];
  readonly #now: () => number;
  readonly #delay: number;
  #running = false;

  constructor(db: Db, relays: string[], now: () => number, delay = MIRROR_DELAY_S) {
    this.#db = db;
    this.#relays = relays;
    this.#now = now;
    this.#delay = delay;
    db.exec(`
      -- Which events each public relay has answered about. A refusal keeps its reason.
      CREATE TABLE IF NOT EXISTS mirrored (
        relay TEXT NOT NULL,
        id TEXT NOT NULL,
        refusal TEXT,
        PRIMARY KEY (relay, id)
      ) WITHOUT ROWID;
      -- What people sent and what counted. Events with the old numbers stay here: another app used those too.
      CREATE TEMP VIEW IF NOT EXISTS to_mirror AS SELECT * FROM (
        SELECT id, pubkey, created_at, json FROM reports r WHERE EXISTS (SELECT 1 FROM line_results l WHERE l.report_id = r.id AND l.accepted = 1)
        UNION ALL SELECT id, pubkey, created_at, json FROM names
        UNION ALL SELECT id, pubkey, created_at, json FROM charge_reports
        UNION ALL SELECT id, pubkey, created_at, json FROM facility_reports
        UNION ALL SELECT id, pubkey, created_at, json FROM pledges
        UNION ALL SELECT json_extract(json, '$.id'), signed_by, json_extract(json, '$.created_at'), json FROM move_halves
      ) WHERE json_extract(json, '$.kind') NOT IN (${Object.keys(OLD_KINDS).join(', ')});`);
  }

  /** Send each relay what it does not have yet. Relays that fail are left for the next time. */
  async run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await Promise.all(this.#relays.map((relay) => this.#copyTo(relay).catch((error: unknown) => console.warn(`Copying to ${relay}:`, String(error)))));
    } finally {
      this.#running = false;
    }
  }

  /** Look for some of the copies on each relay, and send those again that it no longer has. */
  async check(): Promise<void> {
    await Promise.all(this.#relays.map((relay) => this.#checkAt(relay).catch((error: unknown) => console.warn(`Checking ${relay}:`, String(error)))));
  }

  state(): MirrorState[] {
    const counts = this.#db.prepare(`
      SELECT count(*) FILTER (WHERE m.id IS NULL) AS waiting, count(m.refusal) AS refused, count(*) FILTER (WHERE m.id IS NOT NULL AND m.refusal IS NULL) AS copied
      FROM to_mirror t LEFT JOIN mirrored m ON m.relay = ? AND m.id = t.id WHERE t.created_at <= ? AND t.${COUNTS.replace(' AND ', ' AND t.')}`);
    return this.#relays.map((relay) => ({ relay, ...(counts.get(relay, this.#now() - this.#delay) as Omit<MirrorState, 'relay'>) }));
  }

  async #copyTo(url: string): Promise<void> {
    const waiting = this.#db
      .prepare(`SELECT id, json FROM to_mirror WHERE created_at <= ? AND ${COUNTS} AND id NOT IN (SELECT id FROM mirrored WHERE relay = ?) ORDER BY created_at, id LIMIT ?`)
      .all(this.#now() - this.#delay, url, BATCH) as { id: string; json: string }[];
    if (waiting.length === 0) return;
    const answered = this.#db.prepare('INSERT OR REPLACE INTO mirrored (relay, id, refusal) VALUES (?, ?, ?)');
    await withRelay(url, async (relay) => {
      for (const { id, json } of waiting) {
        try {
          await relay.publish(JSON.parse(json) as Event);
          answered.run(url, id, null);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          if (/^duplicate:/.test(reason)) answered.run(url, id, null);
          else if (isFinal(reason)) answered.run(url, id, reason.slice(0, 200));
          else throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      }
    });
  }

  async #checkAt(url: string): Promise<void> {
    const ids = this.#db
      .prepare(`SELECT m.id FROM mirrored m JOIN to_mirror t ON t.id = m.id WHERE m.relay = ? AND m.refusal IS NULL ORDER BY random() LIMIT ?`)
      .pluck()
      .all(url, SAMPLE) as string[];
    if (ids.length === 0) return;
    const found = new Set((await withRelay(url, (relay) => find(relay, ids))).map((e) => e.id));
    const lost = ids.filter((id) => !found.has(id));
    if (lost.length === 0) return;
    console.warn(`${url} no longer has ${lost.length} of ${ids.length} copies. Sending them again`);
    const forget = this.#db.prepare('DELETE FROM mirrored WHERE relay = ? AND id = ?');
    for (const id of lost) forget.run(url, id);
  }
}

async function withRelay<T>(url: string, work: (relay: Relay) => Promise<T>): Promise<T> {
  const relay = await Relay.connect(url);
  try {
    relay.publishTimeout = TIMEOUT_MS;
    return await work(relay);
  } finally {
    relay.close();
  }
}

/** The events with these ids. Throws when the relay does not say that it has sent all it has. */
function find(relay: Relay, ids: string[]): Promise<Event[]> {
  return new Promise((resolve, reject) => {
    const events: Event[] = [];
    const timer = setTimeout(() => reject(new Error('no answer')), TIMEOUT_MS);
    const sub = relay.subscribe([{ ids }], {
      eoseTimeout: TIMEOUT_MS * 2, // so that silence is no answer, not an empty one
      onevent: (event) => events.push(event),
      oneose: () => {
        clearTimeout(timer);
        resolve(events);
        sub.close();
      },
      onclose: (reason) => {
        clearTimeout(timer);
        reject(new Error(reason)); // no effect after oneose
      },
    });
  });
}
