import { createHash } from 'node:crypto';
import { KIND_COPIED, OLD_KINDS, TOPIC } from '@openfumes/protocol';
import type { Event, EventTemplate } from 'nostr-tools/pure';
import type { Db } from './db.js';
import { Relay } from './nostr.js';

// Copies what people sent to public relays, so that it outlives this server. Everything in it is signed by its author.
// The scorer also signs lists of what it accepted (KIND_COPIED), so that a server rebuilt from those relays takes only
// that, and nothing that someone sent to them directly with a made-up date. The lists can be replaced, so blocking
// someone later also takes their events out of a rebuild, although nobody but the author can delete the events themselves.

/** People with a history here are copied soon. New keys wait, for a chance to block spam before it is copied. */
export const MIRROR_DELAY_S = 600;
export const MIRROR_DELAY_NEW_S = 86_400;
/** How much goes to one relay in one go. Public relays limit how fast events may come. */
const BATCH = 200;
const PAUSE_MS = 250;
/** How many events one list names. Some relays take no more than a few hundred tags. */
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
  /** Events due to be copied that it does not have yet */
  waiting: number;
  /** Lists it does not have in their latest form, as when a relay refuses them. A rebuild from it would miss events. */
  listsWaiting: number;
}

export interface MirrorDeps {
  db: Db;
  relays: string[];
  now: () => number;
  /** Signs with the scorer's key */
  sign: (template: EventTemplate) => Event;
  /** Whether someone has reports accepted over enough days to be copied without the long wait */
  isEstablished: (pubkey: string) => boolean;
  /** Whether whoever runs the server has paused the copying */
  paused?: () => boolean;
}

/** A refusal that will be the same next time. Others, such as a limit or an error, are tried again. */
const isFinal = (reason: string) => /^(blocked|invalid|restricted|pow|auth-required):/.test(reason);
const NOT_BLOCKED = 't.id NOT IN (SELECT id FROM blocked) AND t.pubkey NOT IN (SELECT id FROM blocked)';

export class Mirror {
  readonly #deps: MirrorDeps;
  #running = false;
  /** The lists as the last run saw them */
  #latest = new Map<string, { ids: string[]; hash: string }>();

  constructor(deps: MirrorDeps) {
    this.#deps = deps;
    const { db } = deps;
    db.exec(`
      -- When each event reached this server, and the list that names it once it is due. The wait counts from arrival, not
      -- from the date its author gave it. Events that were here before copying began are marked to stay here.
      CREATE TABLE IF NOT EXISTS mirror_queue (id TEXT PRIMARY KEY, at INTEGER NOT NULL, stays INTEGER NOT NULL DEFAULT 0, list TEXT) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS mirror_queue_by_list ON mirror_queue (list);
      -- Which events each public relay has answered about, with the reason of a refusal
      CREATE TABLE IF NOT EXISTS mirrored (relay TEXT NOT NULL, id TEXT NOT NULL, refusal TEXT, PRIMARY KEY (relay, id)) WITHOUT ROWID;
      -- The form of each list that each relay has, and when it was signed, since a newer one must have a later time
      CREATE TABLE IF NOT EXISTS mirror_lists (relay TEXT NOT NULL, list TEXT NOT NULL, hash TEXT, at INTEGER NOT NULL, PRIMARY KEY (relay, list)) WITHOUT ROWID;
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

  /** Send each relay what it does not have yet, and the lists. Relays that fail are left for the next time. */
  async run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      this.#deps.db.prepare('INSERT OR IGNORE INTO mirror_queue (id, at) SELECT id, ? FROM to_mirror').run(this.#deps.now());
      if (this.#deps.paused?.()) return;
      this.#assignLists();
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
    const { db } = this.#deps;
    const counts = db.prepare(`
      SELECT count(*) FILTER (WHERE m.id IS NULL) AS waiting, count(m.refusal) AS refused, count(*) FILTER (WHERE m.id IS NOT NULL AND m.refusal IS NULL) AS copied
      FROM to_mirror t JOIN mirror_queue q ON q.id = t.id AND q.list IS NOT NULL AND ${NOT_BLOCKED} LEFT JOIN mirrored m ON m.relay = ? AND m.id = t.id`);
    const lists = this.#latest;
    const sent = db.prepare('SELECT list, hash FROM mirror_lists WHERE relay = ?');
    return this.#deps.relays.map((relay) => {
      const has = new Map((sent.all(relay) as { list: string; hash: string | null }[]).map((r) => [r.list, r.hash]));
      return { relay, ...(counts.get(relay) as Omit<MirrorState, 'relay' | 'listsWaiting'>), listsWaiting: [...lists].filter(([list, { hash }]) => has.get(list) !== hash).length };
    });
  }

  /** Put each event that is due on a list: its day, and a number for every LIST_SIZE of them. */
  #assignLists(): void {
    const { db, now, isEstablished } = this.#deps;
    const time = now();
    const due = db
      .prepare(`SELECT t.id, t.pubkey, q.at FROM to_mirror t JOIN mirror_queue q ON q.id = t.id AND q.stays = 0 AND q.list IS NULL AND q.at <= ? AND ${NOT_BLOCKED} ORDER BY q.at, t.id`)
      .all(time - MIRROR_DELAY_S) as { id: string; pubkey: string; at: number }[];
    const ready = due.filter((e) => e.at <= time - MIRROR_DELAY_NEW_S || isEstablished(e.pubkey));
    if (ready.length === 0) return;
    const day = new Date(time * 1000).toISOString().slice(0, 10);
    let count = db.prepare("SELECT count(*) FROM mirror_queue WHERE list LIKE ? || ':%'").pluck().get(day) as number;
    const assign = db.prepare('UPDATE mirror_queue SET list = ? WHERE id = ?');
    db.transaction(() => {
      for (const { id } of ready) assign.run(`${day}:${Math.floor(count++ / LIST_SIZE)}`, id);
    })();
  }

  /** Every list with what it names now, leaving out what has since been blocked or cancelled. Kept for the health page. */
  #lists(): Map<string, { ids: string[]; hash: string }> {
    // From the queue, so that a list whose events have all gone is still published again, empty.
    const rows = this.#deps.db
      .prepare(`SELECT q.list, q.id, coalesce(t.id IS NOT NULL AND ${NOT_BLOCKED}, 0) AS counts FROM mirror_queue q LEFT JOIN to_mirror t ON t.id = q.id WHERE q.list IS NOT NULL ORDER BY q.list, q.id`)
      .all() as { list: string; id: string; counts: number }[];
    const lists = new Map<string, { ids: string[]; hash: string }>();
    for (const { list, id, counts } of rows) {
      const found = lists.get(list) ?? { ids: [], hash: '' };
      if (counts) found.ids.push(id);
      lists.set(list, found);
    }
    for (const found of lists.values()) found.hash = createHash('sha256').update(found.ids.join(',')).digest('hex');
    this.#latest = lists;
    return lists;
  }

  async #copyTo(url: string): Promise<void> {
    const { db } = this.#deps;
    const waiting = db
      .prepare(`SELECT t.id, t.json FROM to_mirror t JOIN mirror_queue q ON q.id = t.id AND q.list IS NOT NULL AND ${NOT_BLOCKED}
        WHERE t.id NOT IN (SELECT id FROM mirrored WHERE relay = ?) ORDER BY q.at, t.id LIMIT ?`)
      .all(url, BATCH) as { id: string; json: string }[];
    const sent = new Map((db.prepare('SELECT list, hash, at FROM mirror_lists WHERE relay = ?').all(url) as { list: string; hash: string | null; at: number }[]).map((r) => [r.list, r]));
    const stale = [...this.#lists()].filter(([list, { hash }]) => sent.get(list)?.hash !== hash);
    if (waiting.length === 0 && stale.length === 0) return;
    const answered = db.prepare('INSERT OR REPLACE INTO mirrored (relay, id, refusal) VALUES (?, ?, ?)');
    const listed = db.prepare('INSERT OR REPLACE INTO mirror_lists (relay, list, hash, at) VALUES (?, ?, ?, ?)');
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
      for (const [list, { ids, hash }] of stale) {
        const at = Math.max(this.#deps.now(), (sent.get(list)?.at ?? 0) + 1); // a replacement must be newer
        await relay.publish(this.#deps.sign({
          kind: KIND_COPIED, created_at: at, content: '',
          tags: [['d', list], ...ids.map((id) => ['e', id]), ['t', TOPIC], ['alt', 'Events that the OpenFumes server accepted']],
        }));
        listed.run(url, list, hash, at);
      }
    });
  }

  async #checkAt(url: string): Promise<void> {
    const { db } = this.#deps;
    const sample = db
      .prepare(`SELECT m.id, q.list FROM mirrored m JOIN mirror_queue q ON q.id = m.id JOIN to_mirror t ON t.id = m.id
        WHERE m.relay = ? AND m.refusal IS NULL AND ${NOT_BLOCKED} AND q.list IN (SELECT list FROM mirror_lists WHERE relay = ?) ORDER BY random() LIMIT ?`)
      .all(url, url, SAMPLE) as { id: string; list: string }[];
    if (sample.length === 0) return;
    const ids = sample.map((s) => s.id);
    const scorer = this.#deps.sign({ kind: KIND_COPIED, created_at: 0, content: '', tags: [] }).pubkey;
    const [found, lists] = await withRelay(url, async (relay) => [
      await find(relay, { ids }),
      await find(relay, { kinds: [KIND_COPIED], authors: [scorer], '#e': ids }),
    ]);
    const have = new Set(found.map((e) => e.id));
    const named = new Set(lists.filter((e) => e.pubkey === scorer).flatMap((e) => e.tags.flatMap(([name, id]) => (name === 'e' && id ? [id] : []))));
    const lost = sample.filter((s) => !have.has(s.id));
    const unnamed = sample.filter((s) => !named.has(s.id));
    if (lost.length + unnamed.length === 0) return;
    console.warn(`${url} has lost ${lost.length} of ${ids.length} copies, and the lists of ${unnamed.length}. Sending them again`);
    db.transaction(() => {
      for (const { id } of lost) db.prepare('DELETE FROM mirrored WHERE relay = ? AND id = ?').run(url, id);
      for (const { list } of unnamed) db.prepare('UPDATE mirror_lists SET hash = NULL WHERE relay = ? AND list = ?').run(url, list);
    })();
  }
}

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
