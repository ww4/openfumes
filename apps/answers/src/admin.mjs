// The admin page's side: lists the questions, posts a reply a person approved, and keeps who and what is watched.
// Only this holds the project account's key.
import { existsSync, readFileSync } from 'node:fs';
import { HASHTAG, MAX_REPLY, makeQueue, readSettings, writeSettings } from './queue.mjs';
import { note, noteLink, npub, profileLink, readKey, replyTemplate, sign, toHex } from './nostr.mjs';

export class ReplyError extends Error {}

const SHOWN_DONE = 50;
const MAX_WATCHED = 100;
const MAX_TAGS = 20;
/** Posts with a followed hashtag are looked for this far back, and asked for again at most this often */
const TAGGED_DAYS = 7;
const TAGGED_CACHE_MS = 5 * 60_000;
const TAGGED_SHOWN = 100;

/** Relays match tags exactly, and people capitalize them as they like, so the usual spellings are all asked for. */
export function spellings(tag) {
  const lower = tag.toLowerCase();
  return [...new Set([tag, lower, tag.toUpperCase(), lower.charAt(0).toUpperCase() + lower.slice(1)])];
}

/** `key` is the project account's secret key (nsec or hex), or empty until it is set up. */
export function makeReplies({ file, settingsFile, lastRunFile, key, publish, query = null, now = () => Date.now() }) {
  const queue = makeQueue(file);
  const account = key ? readKey(key) : null;
  // The finder learns from here whose replies to look for.
  if (account) {
    const settings = readSettings(settingsFile);
    if (settings.project !== account.pubkey) writeSettings(settingsFile, { ...settings, project: account.pubkey });
  }

  const view = (item) => {
    const name = (pubkey) => item.names[pubkey] ?? `${npub(pubkey).slice(0, 14)}…`;
    return {
      id: item.id, status: item.status, found: item.found, reason: item.reason ?? null, draft: item.draft ?? '',
      author: name(item.event.pubkey), authorLink: profileLink(item.event.pubkey), link: noteLink(item.id),
      text: item.event.content, at: item.event.created_at,
      context: item.context.map((e) => ({ author: name(e.pubkey), text: e.content.slice(0, 1500), link: noteLink(e.id) })),
      ...(item.status === 'posted' && { posted: item.text, replyLink: noteLink(item.reply), by: item.by, done: item.done }),
      ...(item.status === 'skipped' && { by: item.by, done: item.done }),
    };
  };

  function overview() {
    const all = [...queue.items().values()];
    const list = (status) => all.filter((i) => i.status === status).map(view);
    const done = (status) => list(status).sort((a, b) => b.done.localeCompare(a.done)).slice(0, SHOWN_DONE);
    const s = readSettings(settingsFile);
    const last = lastRunFile && existsSync(lastRunFile) ? Number(readFileSync(lastRunFile, 'utf8')) || null : null;
    return {
      account: account ? npub(account.pubkey) : null,
      lastRun: last ? new Date(last * 1000).toISOString() : null,
      waiting: list('waiting'), mine: list('mine'), other: list('other'), new: list('new').length,
      posted: done('posted'), skipped: done('skipped'),
      settings: { people: s.people.map(npub), posts: s.posts.map(note), toMe: s.toMe.map(npub), tags: s.tags },
    };
  }

  const find = (id) => {
    const item = queue.items().get(id);
    if (!item) throw new ReplyError('There is no such question. Reload the page');
    return item;
  };

  /** Recent posts with a followed hashtag, newest first, by anyone but the project account. Only to read. */
  let taggedCache = null;
  async function tagged() {
    const { tags, project } = readSettings(settingsFile);
    if (!query || tags.length === 0) return { tags, posts: [] };
    const key = tags.join(' ');
    if (taggedCache && taggedCache.key === key && now() - taggedCache.at < TAGGED_CACHE_MS) return taggedCache.view;
    const since = Math.floor(now() / 1000) - TAGGED_DAYS * 86400;
    const found = await query({ kinds: [1], '#t': tags.flatMap(spellings), since, limit: 300 });
    const wanted = new Set(tags.map((t) => t.toLowerCase()));
    const posts = [...new Map(found.map((e) => [e.id, e])).values()]
      .filter((e) => e.pubkey !== project && e.content.trim())
      .map((e) => ({ e, matched: [...new Set(e.tags.filter((t) => t[0] === 't' && typeof t[1] === 'string' && wanted.has(t[1].toLowerCase())).map((t) => t[1].toLowerCase()))] }))
      .filter(({ matched }) => matched.length > 0)
      .sort((a, b) => b.e.created_at - a.e.created_at)
      .slice(0, TAGGED_SHOWN);
    const names = {};
    const people = [...new Set(posts.map(({ e }) => e.pubkey))];
    if (people.length) {
      for (const p of await query({ kinds: [0], authors: people }).catch(() => [])) {
        try {
          const profile = JSON.parse(p.content);
          const n = String(profile.display_name || profile.name || '').trim().slice(0, 60);
          if (n && !(p.pubkey in names)) names[p.pubkey] = n;
        } catch { /* no name */ }
      }
    }
    const view = {
      tags,
      posts: posts.map(({ e, matched }) => ({
        id: e.id, author: names[e.pubkey] ?? `${npub(e.pubkey).slice(0, 14)}…`, authorLink: profileLink(e.pubkey),
        at: e.created_at, text: e.content.slice(0, 2000), link: noteLink(e.id), tags: matched,
      })),
    };
    taggedCache = { key, at: now(), view };
    return view;
  }

  let last = Promise.resolve();
  return {
    overview,
    tagged,
    /** Signs and sends the reply as the project account. One at a time, so the same one is never sent twice. */
    post(id, text, by) {
      const run = last.then(async () => {
        if (!account) throw new ReplyError('The project account is not set up yet. Run openfumes-answers-setup on the server');
        const item = find(id);
        if (item.status === 'posted') throw new ReplyError('That one was answered already');
        const content = String(text ?? '').trim();
        if (!content) throw new ReplyError('Write a reply first');
        if (content.length > MAX_REPLY) throw new ReplyError(`Keep it under ${MAX_REPLY} characters`);
        const event = sign(replyTemplate(item.event, content), account.secret);
        const relays = await publish(event).catch((error) => { throw new ReplyError(`Not sent: ${error.message}`); });
        queue.posted(id, { reply: event.id, text: content, relays, by });
      });
      last = run.catch(() => {});
      return run;
    },
    skip(id, by) { find(id); queue.skipped(id, by); },
    /** Back from skipped to where it was, or from "not about OpenFumes" to the drafts */
    restore(id, by) {
      const item = find(id);
      if (item.status === 'skipped') queue.moved(id, item.back && item.back !== 'skipped' ? item.back : 'mine', by);
      else if (item.status === 'other') queue.moved(id, 'mine', by);
    },
    /** Lists of npubs and note or nevent ids, as people paste them. Says which ones it could not read. */
    watch({ people = [], posts = [], toMe = [], tags = [] }) {
      const read = (values, want) => {
        if (!Array.isArray(values) || values.length > MAX_WATCHED) throw new ReplyError(`At most ${MAX_WATCHED} in each list`);
        const hex = values.map((v) => [v, toHex(v, want)]);
        const bad = hex.filter(([, h]) => !h).map(([v]) => String(v).slice(0, 40));
        if (bad.length) throw new ReplyError(`Not a Nostr ${want === 'pubkey' ? 'account (npub)' : 'post (note or nevent)'}: ${bad.join(', ')}`);
        return [...new Set(hex.map(([, h]) => h))];
      };
      if (!Array.isArray(tags) || tags.length > MAX_TAGS) throw new ReplyError(`At most ${MAX_TAGS} hashtags`);
      const cleaned = tags.map((t) => String(t).trim().replace(/^#+/, '')).filter(Boolean);
      const badTags = cleaned.filter((t) => !HASHTAG.test(t));
      if (badTags.length) throw new ReplyError(`Not a hashtag: ${badTags.map((t) => t.slice(0, 40)).join(', ')}. Use letters, digits and _ only`);
      // Each spelling stays, since relays only find the capitals they are asked for.
      const unique = [...new Set(cleaned)];
      const saved = readSettings(settingsFile);
      writeSettings(settingsFile, { ...saved, people: read(people, 'pubkey'), posts: read(posts, 'event'), toMe: read(toMe, 'pubkey'), tags: unique });
      taggedCache = null;
    },
  };
}
