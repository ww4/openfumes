// What was asked, the drafts, and what a person decided about each. One file that is only ever added to; the newest
// word about a question counts. The finder (run.mjs) adds questions and drafts, the admin page adds the decisions.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export const MAX_REPLY = 2000;
/** People and posts to watch, and people whose questions always go to a person, each a list of hex; and hashtags to follow, as typed. */
export const NO_SETTINGS = { project: null, people: [], posts: [], toMe: [], tags: [] };
/** A hashtag as Nostr apps tag it: letters, digits and underscores */
export const HASHTAG = /^[\p{L}\p{N}_]{1,40}$/u;

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; /* a blank or half-written line */ }
});

export function readSettings(file) {
  if (!existsSync(file)) return { ...NO_SETTINGS };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const list = (x) => (Array.isArray(x) ? x.filter((v) => /^[0-9a-f]{64}$/.test(v)) : []);
    const tags = Array.isArray(saved.tags) ? saved.tags.filter((t) => typeof t === 'string' && HASHTAG.test(t)) : [];
    return { project: /^[0-9a-f]{64}$/.test(saved.project) ? saved.project : null, people: list(saved.people), posts: list(saved.posts), toMe: list(saved.toMe), tags };
  } catch {
    console.error(`${file} is damaged, so nothing is watched until it is saved again`);
    return { ...NO_SETTINGS };
  }
}

export function writeSettings(file, settings) {
  writeFileSync(`${file}.tmp`, JSON.stringify(settings), { mode: 0o600, flush: true });
  renameSync(`${file}.tmp`, file);
}

/**
 * Where a question stands:
 * - new: found, no draft yet
 * - waiting: a draft the project account may post
 * - mine: for the person to answer themselves (criticism, privacy, a well-known account, or nothing to go on)
 * - other: not about OpenFumes, or nothing to answer
 * - posted, skipped
 */
export function makeQueue(file) {
  const add = (entries) => appendFileSync(file, entries.map((e) => `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`).join(''), { mode: 0o600, flush: true });

  function items() {
    const all = new Map();
    for (const r of lines(file)) {
      const item = all.get(r.id);
      if (r.type === 'found') { if (!item) all.set(r.id, { id: r.id, found: r.at, event: r.event, context: r.context ?? [], names: r.names ?? {}, status: 'new', failures: 0 }); continue; }
      if (!item) continue;
      if (r.type === 'drafted') Object.assign(item, { status: r.route, reason: r.reason, draft: r.reply, drafted: r.at });
      else if (r.type === 'failed') item.failures += 1;
      else if (r.type === 'posted') Object.assign(item, { status: 'posted', reply: r.reply, text: r.text, relays: r.relays, by: r.by, done: r.at });
      else if (r.type === 'skipped') Object.assign(item, { status: 'skipped', by: r.by, done: r.at, back: item.status });
      else if (r.type === 'moved') Object.assign(item, { status: r.to, by: r.by });
    }
    return all;
  }

  return {
    items,
    found: (event, context, names) => add([{ type: 'found', id: event.id, event, context, names }]),
    drafted: (id, { route, reason, reply }) => add([{ type: 'drafted', id, route, reason, reply }]),
    failed: (id, error) => add([{ type: 'failed', id, error: String(error).slice(0, 300) }]),
    posted: (id, { reply, text, relays, by }) => add([{ type: 'posted', id, reply, text, relays, by }]),
    skipped: (id, by) => add([{ type: 'skipped', id, by }]),
    /** Puts a question in another list: back from skipped, or from "not about OpenFumes" to the drafts */
    moved: (id, to, by) => add([{ type: 'moved', id, to, by }]),
  };
}
