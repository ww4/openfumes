// Tells pledgers, in a private message from the project account, when someone has earned the sats they pledged. The
// scorer publishes each claim on the server's own relay; whether it is still unpaid comes from the scorer's API. One
// message when a claim is made, and one reminder two days later if it is still unpaid. Nothing else is ever sent.
//
// The messages are NIP-17: sealed and gift-wrapped, so relays see neither who sent them nor what they say. They go to
// the relays the pledger named for messages (kind 10050), or to the usual public ones.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import * as nip17 from 'nostr-tools/nip17';
import { makeRelays, readKey, RELAYS } from './nostr.mjs';

const KIND_CLAIM = 3663;
const KIND_DM_RELAYS = 10050;
const LOOK_BACK_S = 14 * 24 * 3600;
export const REMIND_AFTER_S = 2 * 24 * 3600;
const MAX_DM_RELAYS = 5;
/**
 * A message to someone's separate key waits this long after the claim, different for each claim, so that nobody who
 * sees the public claim and a message arrive for that key soon after can tell that the two keys belong together.
 */
export const FORWARD_DELAY_S = [3600, 6 * 3600];
/**
 * A pledger can name any key to get these messages, and that key is not asked. So nobody gets more than a few a day,
 * whoever names them, and the account sends no more than this in a day in all. What does not fit waits for a later run.
 */
export const MAX_PER_KEY_A_DAY = 4;
export const MAX_A_DAY = 200;
const DAY_S = 24 * 3600;

export function forwardDelay(claimId) {
  const [least, most] = FORWARD_DELAY_S;
  return least + (parseInt(createHash('sha256').update(claimId).digest('hex').slice(0, 8), 16) % (most - least));
}

const FUEL = { regular: 'regular', midgrade: 'midgrade', premium: 'premium', diesel: 'diesel', def: 'DEF', e85: 'E85', ethanol_free: 'ethanol-free' };

/** The server says which currency a price is in, and gives one outside the US only when asked for that country. */
const COUNTRIES = 'US,CA';
const priceText = ({ mills, currency }) => (currency === 'CAD' ? `${(mills / 10).toFixed(1)}¢/L` : `$${(mills / 1000).toFixed(3)}`);

/** The message for a claim. `reminder` is the second one. */
export function noticeText(claim, appUrl, reminder = false) {
  const fuel = FUEL[claim.price?.fuel] ?? String(claim.price?.fuel ?? 'fuel').replace(/_/g, ' ');
  const price = claim.price ? ` at ${priceText(claim.price)}` : '';
  const where = claim.stationName || 'a station';
  const what = claim.listMaxSats !== undefined ? `the automatic reward on your watch list (${claim.sats} sats)` : `the ${claim.sats} sats you pledged there`;
  const lead = reminder ? 'A reminder: ' : '';
  return `${lead}Someone reported ${fuel}${price} at ${where}, so ${what} ${reminder ? 'are still' : 'are now'} owed to them.\n\n`
    + `Open OpenFumes and go to the You tab to pay it: ${appUrl}\n\n`
    + 'This is an automatic message from OpenFumes. Replies are not read here.';
}

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; }
});

export function makeClaimNotices({
  key, scorerUrl, appUrl, file, messageToFile = null, localRelay = 'ws://127.0.0.1:7777',
  local = makeRelays([localRelay]), publicRelays = makeRelays(), fetch = globalThis.fetch, now = () => Math.floor(Date.now() / 1000),
  publishTo = (relays, event) => makeRelays(relays).publish(event),
}) {
  const { secret } = readKey(key);
  const getJson = async (path) => {
    const res = await fetch(`${scorerUrl}${path}`);
    if (!res.ok) throw new Error(`The scorer answered ${res.status} for ${path}`);
    return res.json();
  };

  /** Where this person reads private messages */
  async function inboxOf(pubkey) {
    const lists = await publicRelays.query({ kinds: [KIND_DM_RELAYS], authors: [pubkey], limit: 5 }, 8_000).catch(() => []);
    const newest = lists.sort((a, b) => b.created_at - a.created_at)[0];
    const named = (newest?.tags ?? []).filter((t) => t[0] === 'relay' && /^wss:\/\//.test(t[1] ?? '')).map((t) => t[1]).slice(0, MAX_DM_RELAYS);
    return named.length > 0 ? named : RELAYS;
  }

  /** Where each pledger wants these messages, when not to the key they pledged with. The newest word counts. */
  function forwards() {
    const to = new Map();
    if (messageToFile) for (const s of read(messageToFile)) if (/^[0-9a-f]{64}$/.test(s.pubkey)) to.set(s.pubkey, s.to);
    return to;
  }

  /** When each key was last sent messages. Kept in memory only, so that no file links a key to its messages. */
  const sentTo = new Map();
  const recently = (times) => times.filter((at) => at > now() - DAY_S);
  const sentToday = () => read(file).filter((s) => s.at > now() - DAY_S).length;

  async function send(claim, recipient, reminder) {
    const wrap = nip17.wrapEvent(secret, { publicKey: recipient }, noticeText(claim, appUrl, reminder));
    const took = await publishTo(await inboxOf(recipient), wrap);
    sentTo.set(recipient, [...recently(sentTo.get(recipient) ?? []), now()]);
    // Which key got it is not kept, so this file does not link the two keys too.
    appendFileSync(file, `${JSON.stringify({ at: now(), claim: claim.id, stage: reminder ? 'reminder' : 'first', relays: took.length })}\n`, { mode: 0o600, flush: true });
  }

  /** Looks for claims to tell about. Returns how many messages went out. */
  async function run() {
    const { pubkey: scorer } = await getJson('/v1/scorer');
    const since = now() - LOOK_BACK_S;
    const claims = (await local.query({ kinds: [KIND_CLAIM], authors: [scorer], since }, 10_000))
      .map((e) => ({ id: e.id, pledger: e.tags.find((t) => t[0] === 'p' && t[3] === 'pledger')?.[1], createdAt: e.created_at }))
      .filter((c) => /^[0-9a-f]{64}$/.test(c.pledger ?? ''));
    const sent = new Map();
    for (const s of read(file)) sent.set(`${s.claim} ${s.stage}`, s.at);
    const views = new Map();
    const to = forwards();
    let count = 0;
    let today = sentToday();
    for (const { id, pledger, createdAt } of claims) {
      if (today >= MAX_A_DAY) {
        console.error(`Sent ${today} messages in a day, so the rest wait`);
        break;
      }
      const first = sent.get(`${id} first`);
      if (first !== undefined && (sent.has(`${id} reminder`) || now() - first < REMIND_AFTER_S)) continue;
      const recipient = to.get(pledger) ?? pledger;
      if (first === undefined && recipient !== pledger && now() - createdAt < forwardDelay(id)) continue;
      if (!views.has(pledger)) views.set(pledger, await getJson(`/v1/claims?pledger=${pledger}&countries=${COUNTRIES}`).catch(() => []));
      const claim = views.get(pledger).find((c) => c.id === id);
      if (!claim || claim.status !== 'unpaid') continue;
      if (recently(sentTo.get(recipient) ?? []).length >= MAX_PER_KEY_A_DAY) continue;
      try {
        await send(claim, recipient, first !== undefined);
        count += 1;
        today += 1;
      } catch (error) {
        console.error(`Could not tell ${pledger.slice(0, 8)} about claim ${id.slice(0, 8)}: ${error.message}`);
      }
    }
    return count;
  }

  return { run };
}
