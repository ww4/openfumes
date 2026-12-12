// Finds what people said to or about the watched accounts and posts that nobody of ours has answered yet.

/** More than this in one run is most likely spam, and each one costs a draft */
export const MAX_PER_RUN = 40;
const KINDS = [1, 1111];

const tagged = (e, name) => e.tags.filter((t) => t[0] === name && typeof t[1] === 'string').map((t) => t[1]);

/** The post this one answers, and the start of its thread (NIP-10 markers, else the last e tag; NIP-22 lower-case e) */
export function thread(e) {
  const es = e.tags.filter((t) => t[0] === 'e' && t[3] !== 'mention');
  const marked = (m) => es.find((t) => t[3] === m)?.[1];
  const parent = marked('reply') ?? marked('root') ?? es.at(-1)?.[1] ?? null;
  const root = (e.kind === 1111 ? tagged(e, 'E')[0] : marked('root')) ?? parent;
  return { parent, root };
}

function name(profile) {
  try {
    const p = JSON.parse(profile.content);
    const n = String(p.display_name || p.name || '').trim().slice(0, 60);
    return n || null;
  } catch { return null; }
}

/**
 * `query(filter)` asks the relays. `known` has the ids already in the queue. Returns new questions, oldest first,
 * each with the posts it answers and people's names.
 */
export async function findQuestions({ query, settings, since, known }) {
  const ours = [...new Set([settings.project, ...settings.people].filter(Boolean))];
  const filters = [];
  if (ours.length) filters.push({ kinds: KINDS, '#p': ours, since, limit: 500 });
  if (settings.posts.length) {
    filters.push({ kinds: KINDS, '#e': settings.posts, since, limit: 500 }, { kinds: KINDS, '#E': settings.posts, since, limit: 500 }, { kinds: KINDS, '#q': settings.posts, since, limit: 500 });
  }
  if (!filters.length) return [];
  const seen = new Map();
  for (const filter of filters) for (const e of await query(filter)) seen.set(e.id, e);
  let asked = [...seen.values()].filter((e) => !ours.includes(e.pubkey) && !known.has(e.id) && e.content.trim());
  if (!asked.length) return [];

  // Something one of us already answered, here or in a Nostr app, is left alone.
  if (ours.length) {
    const answers = await query({ kinds: KINDS, authors: ours, '#e': asked.map((e) => e.id), limit: 500 });
    const answered = new Set(answers.flatMap((a) => tagged(a, 'e')));
    asked = asked.filter((e) => !answered.has(e.id));
  }
  asked.sort((a, b) => a.created_at - b.created_at);
  asked = asked.slice(-MAX_PER_RUN);

  const above = [...new Set(asked.flatMap((e) => Object.values(thread(e))).filter(Boolean))];
  const posts = above.length ? new Map((await query({ ids: above })).map((e) => [e.id, e])) : new Map();
  const people = [...new Set([...asked, ...posts.values()].map((e) => e.pubkey))];
  const names = {};
  for (const p of await query({ kinds: [0], authors: people })) {
    const n = name(p);
    if (n && !(p.pubkey in names)) names[p.pubkey] = n;
  }
  return asked.map((event) => {
    const { root, parent } = thread(event);
    const context = [...new Set([root, parent])].map((id) => posts.get(id)).filter(Boolean);
    const who = [event, ...context].map((e) => e.pubkey);
    return { event, context, names: Object.fromEntries(who.filter((p) => names[p]).map((p) => [p, names[p]])) };
  });
}
