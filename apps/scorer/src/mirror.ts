import { KIND_COPIED, OLD_KINDS, TOPIC } from '@openfumes/protocol';
import type { Event, EventTemplate } from 'nostr-tools/pure';
import type { Db } from './db.js';
import { Relay } from './nostr.js';

// Copies what people sent to public relays, so that it outlives this server. Everything in it is signed by its author.
// After each copy the scorer signs a list of what it copied (KIND_COPIED), so that a server rebuilt from those relays
// takes only what this one had accepted, and nothing that someone sent to them directly with a made-up date.

/** Time for whoever runs the server to block something before it is copied, since a copy cannot be taken back */
export const MIRROR_DELAY_S = 604_800; // 7 days
/** How much goes to one relay in one go. Public relays limit how fast events may come. */
const BATCH = 200;
const PAUSE_MS = 250;
/** How many ids one list names. Some relays take no more than a few hundred tags. */
const LIST_SIZE = 200;
/** How many copies to look for at once, to see that a relay keeps them */
const SAMPLE = 50;
const TIMEOUT_MS = 10_000;

export interface MirrorState {
  relay: string;
  /** Events the relay has taken and not lost since, as far as known */
  copied: number;
  /** Events it does not want */
  refused: number;
  /** Events old enough to be copied that it does not have yet */
  waiting: number;
  /** Copies that no list there names yet, as when a relay refuses the lists. A rebuild would leave them out. */
  unlisted: number;
}

export interface MirrorDeps {
  db: Db;
  relays: string[];
  now: () => number;
  /** Signs with the scorer's key */
  sign: (template: EventTemplate) => Event;
  /** Whether whoever runs the server has paused the copying */
  paused?: () => boolean;
  delay?: number;
}

/** A refusal that will be the same next time. Others, such as a limit or an error, are tried again. */
const isFinal = (reason: string) => /^(blocked|invalid|restricted|pow|auth-required):/.test(reason);
const NOT_BLOCKED = 't.id NOT IN (SELECT id FROM blocked) AND t.pubkey NOT IN (SELECT id FROM blocked)';

export class Mirror {
  readonly #deps: MirrorDeps;
  readonly #delay: number;
  #running = false;

  constructor(deps: MirrorDeps) {
    this.#deps = deps;
    this.#delay = deps.delay ?? MIRROR_DELAY_S;
    const { db } = deps;
    db.exec(`
      -- When each event reached this server. The wait before copying counts from then, not from the date its author gave it.
      -- Events that were here before copying began are marked to stay here.
      CREATE TABLE IF NOT EXISTS mirror_queue (id TEXT PRIMARY KEY, at INTEGER NOT NULL, stays INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
      -- Which events each public relay has answered about, with the reason of a refusal, and whether a signed list there names it
      CREATE TABLE IF NOT EXISTS mirrored (
        relay TEXT NOT NULL,
        id TEXT NOT NULL,
        refusal TEXT,
        listed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (relay, id)
      ) WITHOUT ROWID;
      -- What people sent and what counted: no rejected report, no cancelled pledge, and nothing with the old kind numbers,
      -- which another app used too
      CREATE TEMP VIEW IF NOT EXISTS to_mirror AS SELECT * FROM (
        SELECT id, pubkey, json FROM reports r WHERE EXISTS (SELECT 1 FROM line_results l WHERE l.report_id = r.id AND l.accepted = 1)
        UNION ALL SELECT id, pubkey, json FROM names
        UNION ALL SELECT id, pubkey, json FROM charge_reports
        UNION ALL SELECT id, pubkey, json FROM facility_reports
        UNION ALL SELECT id, pubkey, json FROM pledges WHERE status <> 'cancelled'
        UNION ALL SELECT json_extract(json, '$.id'), json_extract(json, '$.pubkey'), json FROM move_halves
      ) WHERE json_extract(json, '$.kind') NOT IN (${Object.keys(OLD_KINDS).join(', ')});`);
    const started = db.prepare('SELECT count(*) FROM mirror_queue').pluck().get() as number;
    if (started === 0) db.prepare('INSERT INTO mirror_queue (id, at, stays) SELECT id, ?, 1 FROM to_mirror').run(deps.now());
  }

  /** Send each relay what it does not have yet, and the list of it. Relays that fail are left for the next time. */
  async run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      this.#deps.db.prepare('INSERT OR IGNORE INTO mirror_queue (id, at) SELECT id, ? FROM to_mirror').run(this.#deps.now());
      if (this.#deps.paused?.()) return;
      await Promise.all(this.#deps.relays.map((relay) => this.#copyTo(relay).catch((error: unknown) => console.warn(`Copying to ${relay}:`, String(error)))));
    } finally {
      this.#running = false;
    }
  }

  /** Look for some of the copies and lists on each relay, and send again what it no longer has. */
  async check(): Promise<void> {
    await Promise.all(this.#deps.relays.map((relay) => this.#checkAt(relay).catch((error: unknown) => console.warn(`Checking ${relay}:`, String(error)))));
  }

  state(): MirrorState[] {
    const counts = this.#deps.db.prepare(`
      SELECT count(*) FILTER (WHERE m.id IS NULL) AS waiting, count(m.refusal) AS refused, count(*) FILTER (WHERE m.id IS NOT NULL AND m.refusal IS NULL) AS copied,
        count(*) FILTER (WHERE m.id IS NOT NULL AND m.refusal IS NULL AND m.listed = 0) AS unlisted
      FROM ${DUE} LEFT JOIN mirrored m ON m.relay = ? AND m.id = t.id`);
    return this.#deps.relays.map((relay) => ({ relay, ...(counts.get(this.#deps.now() - this.#delay, relay) as Omit<MirrorState, 'relay'>) }));
  }

  async #copyTo(url: string): Promise<void> {
    const { db } = this.#deps;
    const waiting = db
      .prepare(`SELECT t.id, t.json FROM ${DUE} WHERE t.id NOT IN (SELECT id FROM mirrored WHERE relay = ?) ORDER BY q.at, t.id LIMIT ?`)
      .all(this.#deps.now() - this.#delay, url, BATCH) as { id: string; json: string }[];
    const unlisted = () => db.prepare('SELECT id FROM mirrored WHERE relay = ? AND refusal IS NULL AND listed = 0 ORDER BY id').pluck().all(url) as string[];
    if (waiting.length === 0 && unlisted().length === 0) return;
    const answered = db.prepare('INSERT OR REPLACE INTO mirrored (relay, id, refusal) VALUES (?, ?, ?)');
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
        await sleep(PAUSE_MS);
      }
      const listed = db.prepare('UPDATE mirrored SET listed = 1 WHERE relay = ? AND id = ?');
      const ids = unlisted();
      for (let i = 0; i < ids.length; i += LIST_SIZE) {
        const part = ids.slice(i, i + LIST_SIZE);
        await relay.publish(this.#deps.sign({
          kind: KIND_COPIED, created_at: this.#deps.now(), content: '',
          tags: [...part.map((id) => ['e', id]), ['t', TOPIC], ['alt', 'Events that the OpenFumes server accepted, and copied to this relay']],
        }));
        db.transaction(() => part.forEach((id) => listed.run(url, id)))();
      }
    });
  }

  async #checkAt(url: string): Promise<void> {
    const { db } = this.#deps;
    const ids = db
      .prepare('SELECT m.id FROM mirrored m JOIN to_mirror t ON t.id = m.id WHERE m.relay = ? AND m.refusal IS NULL AND m.listed = 1 ORDER BY random() LIMIT ?')
      .pluck()
      .all(url, SAMPLE) as string[];
    if (ids.length === 0) return;
    const scorer = this.#deps.sign({ kind: KIND_COPIED, created_at: 0, content: '', tags: [] }).pubkey;
    const [found, lists] = await withRelay(url, async (relay) => [
      await find(relay, { ids }),
      await find(relay, { kinds: [KIND_COPIED], authors: [scorer], '#e': ids }),
    ]);
    const have = new Set(found.map((e) => e.id));
    const named = new Set(lists.flatMap((e) => e.tags.flatMap(([name, id]) => (name === 'e' && id ? [id] : []))));
    const lost = ids.filter((id) => !have.has(id));
    const unnamed = ids.filter((id) => have.has(id) && !named.has(id));
    if (lost.length + unnamed.length === 0) return;
    console.warn(`${url} has lost ${lost.length} of ${ids.length} copies and the lists of ${unnamed.length}. Sending them again`);
    db.transaction(() => {
      for (const id of lost) db.prepare('DELETE FROM mirrored WHERE relay = ? AND id = ?').run(url, id);
      for (const id of unnamed) db.prepare('UPDATE mirrored SET listed = 0 WHERE relay = ? AND id = ?').run(url, id);
    })();
  }
}

/** SQL for what may be copied now, given the latest time of arrival that is old enough. Alias t for the event, q for its arrival. */
const DUE = `to_mirror t JOIN mirror_queue q ON q.id = t.id AND q.stays = 0 AND q.at <= ? AND ${NOT_BLOCKED}`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRelay<T>(url: string, work: (relay: Relay) => Promise<T>): Promise<T> {
  const relay = await Relay.connect(url);
  try {
    relay.publishTimeout = TIMEOUT_MS;
    return await work(relay);
  } finally {
    relay.close();
  }
}

/** The events matching a filter. Throws when the relay does not say that it has sent all it has. */
function find(relay: Relay, filter: Parameters<Relay['subscribe']>[0][number]): Promise<Event[]> {
  return new Promise((resolve, reject) => {
    const events: Event[] = [];
    const timer = setTimeout(() => reject(new Error('no answer')), TIMEOUT_MS);
    const sub = relay.subscribe([filter], {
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
