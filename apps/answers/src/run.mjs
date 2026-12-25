// One round: find new questions on Nostr and draft a reply to each. Run by openfumes-answers.timer. It holds no Nostr
// key and posts nothing; the admin page does that once a person has approved a reply.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { makeDrafter } from './draft.mjs';
import { findQuestions } from './find.mjs';
import { makeRelays } from './nostr.mjs';
import { makeQueue, readSettings } from './queue.mjs';

/** A draft that failed this often is left for the person, so a broken one doesn't cost money every 15 minutes. */
const TRIES = 3;
/** On the first run, and after a long stop, look back this far */
const FIRST_LOOK_S = 3 * 86_400;
/** Relays can take a while to get a post, so each run looks back over the last runs too */
const OVERLAP_S = 3_600;
/** Anyone can tag the account, and each draft costs money. Past these, a question waits for the person without a draft. */
export const MAX_DRAFTS_A_DAY = 150;
export const MAX_DRAFTS_PER_AUTHOR_A_DAY = 5;

export async function round({ queue, settings, query, draft, lastRun, now = Math.floor(Date.now() / 1000), log = console.log }) {
  const since = Math.max(now - FIRST_LOOK_S, (lastRun ?? 0) - OVERLAP_S);
  const items = queue.items();
  const found = await findQuestions({ query, settings, since, known: new Set(items.keys()) });
  for (const { event, context, names } of found) queue.found(event, context, names);

  let drafted = 0;
  const all = [...queue.items().values()];
  const dayAgo = new Date((now - 86_400) * 1000).toISOString();
  const lately = all.filter((i) => i.drafted && i.drafted >= dayAgo && !String(i.reason ?? '').startsWith('No draft'));
  let today = lately.length;
  const byAuthor = new Map();
  for (const i of lately) byAuthor.set(i.event.pubkey, (byAuthor.get(i.event.pubkey) ?? 0) + 1);
  for (const item of all) {
    if (item.status !== 'new' || item.failures >= TRIES) continue;
    const author = item.event.pubkey;
    if (today >= MAX_DRAFTS_A_DAY || (byAuthor.get(author) ?? 0) >= MAX_DRAFTS_PER_AUTHOR_A_DAY) {
      queue.drafted(item.id, { route: 'mine', reason: today >= MAX_DRAFTS_A_DAY ? 'No draft: the limit of drafts for a day was reached' : 'No draft: this account has asked a lot today', reply: '' });
      continue;
    }
    today += 1;
    byAuthor.set(author, (byAuthor.get(author) ?? 0) + 1);
    if (settings.toMe.includes(item.event.pubkey)) {
      // Still drafted, so there is something to start from, but never as one for the project account.
      try {
        const out = await draft(item);
        queue.drafted(item.id, { ...out, route: out.route === 'other' ? 'other' : 'mine', reason: `On your list of people to answer yourself. ${out.reason}` });
      } catch (error) { queue.failed(item.id, error.message); log(`draft failed: ${error.message}`); }
      continue;
    }
    try {
      queue.drafted(item.id, await draft(item));
      drafted += 1;
    } catch (error) {
      queue.failed(item.id, error.message);
      log(`draft failed: ${error.message}`);
    }
  }
  log(`found ${found.length}, drafted ${drafted}`);
  return now;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { env } = process;
  const need = (name) => env[name] || (() => { throw new Error(`${name} is not set`); })();
  const lastFile = need('ANSWERS_LAST_RUN');
  const settings = readSettings(need('ANSWERS_SETTINGS'));
  if (!settings.project && !settings.people.length && !settings.posts.length) {
    console.log('Nothing to watch yet. Set up the project account with openfumes-answers-setup');
    process.exit(0);
  }
  const knowledge = need('ANSWERS_KNOWLEDGE').split(':').map((f) => readFileSync(f, 'utf8')).join('\n\n---\n\n');
  const lastRun = existsSync(lastFile) ? Number(readFileSync(lastFile, 'utf8')) || null : null;
  const relays = makeRelays(env.ANSWER_RELAYS ? env.ANSWER_RELAYS.split(',') : undefined);
  const at = await round({
    queue: makeQueue(need('ANSWERS_FILE')), settings, lastRun,
    query: (filter) => relays.query(filter),
    draft: makeDrafter({ apiKey: need('ANTHROPIC_API_KEY'), knowledge, ...(env.ANSWERS_MODEL && { model: env.ANSWERS_MODEL }) }),
  });
  writeFileSync(lastFile, String(at));
}
