// The page for approving beta testers and reading their feedback. Run by openfumes-admin.service, reached only through Cloudflare Access.
// Approving someone adds them to the Access group whose members may open the app. Cloudflare holds that list, so a
// change made there shows here too.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { CloudflareError, makeLoginCheck, makeTesters } from './access.mjs';
import { compose, composeReply, DEFAULT_MESSAGE, EMAIL, MAX_REPLY, problemIn, reachBy } from './message.mjs';
import { MailError, makeCloudflareMail, makePostmark, page } from './mail.mjs';
import { makeNotifier, readCopy } from './notify.mjs';
import { reviewDue, waitingPhotos, zip } from './review.mjs';
import { makeKeys } from './keys.mjs';
import { makeOsm, MAX_BATCH, OsmError } from './osm.mjs';
import { makeReplies, ReplyError } from '../../apps/answers/src/admin.mjs';
import { makeRelays } from '../../apps/answers/src/nostr.mjs';
import { makeClaimNotices } from '../../apps/answers/src/notices.mjs';

const { env } = process;
const need = (name) => env[name] || (() => { throw new Error(`${name} is not set`); })();
const PORT = Number(env.PORT || 4191);
const REQUESTS = need('REQUESTS_FILE');
const FEEDBACK = need('FEEDBACK_FILE');
/** Left out, there are no photos to show */
const PHOTOS = env.PHOTOS_DIR;
const PHOTO = /^\/photos\/([0-9a-f-]{36})\.jpg$/;
/** Which photos were downloaded for review, one line for each download */
const REVIEWED = PHOTOS ? need('REVIEWED_FILE') : null;
const DECLINED = need('DECLINED_FILE');
const DONE = need('DONE_FILE');
const MESSAGE = need('MESSAGE_FILE');
const EMAILED = need('EMAILED_FILE');
/** What the owner wrote back to feedback, from this page */
const ANSWERED = need('ANSWERED_FILE');
const APP_URL = need('APP_URL');
/** Set when only approved keys may send. Then emails are approved with an invitation link, and keys on their own. */
const keys = env.APPROVED_FILE ? makeKeys({
  approvedFile: env.APPROVED_FILE, logFile: need('KEYS_FILE'), requestsFile: need('ACCESS_REQUESTS_FILE'), invitesFile: need('INVITES_FILE'),
  appUrl: APP_URL, scorerUrl: need('SCORER_URL'),
}) : null;
const KEY = /^[0-9a-f]{64}$/;
/** Who is approved by email, as Cloudflare last said, for letting in the keys that bring their invitation */
let approvedEmails = null;
const VERSION = env.VERSION || 'unknown';

const whoIs = makeLoginCheck({ team: need('ACCESS_TEAM'), audience: need('ACCESS_AUD') });
const testers = makeTesters({ account: need('CF_ACCOUNT_ID'), token: need('CF_API_TOKEN'), name: need('ACCESS_GROUP'), api: env.CF_API });

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; /* a blank or half-written line */ }
});

// Postmark once it has a token, for every email. Without one, the emails to the owner go through Cloudflare, and testers
// are emailed from the owner's own mail app.
const postmark = env.POSTMARK_TOKEN ? makePostmark({ token: env.POSTMARK_TOKEN, api: env.POSTMARK_API }) : null;
const mailer = postmark ?? makeCloudflareMail({ account: need('CF_ACCOUNT_ID'), token: need('CF_API_TOKEN'), api: env.CF_API });
const SENDER = { address: need('MAIL_FROM'), name: env.MAIL_FROM_NAME || 'OpenFumes' };

const notifier = makeNotifier({
  mailer, from: need('NOTIFY_FROM'), to: env.NOTIFY_TO,
  file: need('NOTIFIED_FILE'), page: env.ADMIN_URL, copy: () => readCopy(env.OFFSITE_FILE),
  lists: { requests: () => read(REQUESTS), feedback: () => read(FEEDBACK) },
  review: () => (PHOTOS ? reviewState() : null),
});

/** Photos still on the server, oldest first */
const photosKept = () => read(join(PHOTOS, 'photos.jsonl')).filter((p) => typeof p.id === 'string' && existsSync(join(PHOTOS, `${p.id}.jpg`)));
/** Those not yet downloaded for review */
const waiting = () => waitingPhotos(photosKept(), read(REVIEWED));

/** How many photos wait for review, and whether that is a batch */
function reviewState() {
  const photos = waiting();
  return { count: photos.length, due: reviewDue(photos) };
}

/** The photos waiting for review and what the app said about each, as one file, and mark them reviewed. */
function takeForReview(who) {
  const batch = waiting();
  if (batch.length === 0) return null;
  const list = batch.map((p) => `${JSON.stringify(p)}\n`).join('');
  const archive = zip([{ name: 'photos.jsonl', data: Buffer.from(list) }, ...batch.map((p) => ({ name: `${p.id}.jpg`, data: readFileSync(join(PHOTOS, `${p.id}.jpg`)) }))]);
  appendFileSync(REVIEWED, `${JSON.stringify({ at: new Date().toISOString(), by: who, ids: batch.map((p) => p.id) })}\n`, { mode: 0o600, flush: true });
  return archive;
}

/** Only once openfumes-osm-setup has given it an account */
const osm = env.OSM_TOKEN ? makeOsm({ token: env.OSM_TOKEN, scorer: need('SCORER_URL'), file: need('OSM_FILE'), about: need('OSM_ABOUT'), api: env.OSM_API }) : null;
/** Questions on Nostr, answered by the project account once a person approved the reply. apps/answers */
const answerRelays = makeRelays(env.ANSWER_RELAYS ? env.ANSWER_RELAYS.split(',') : undefined);
const replies = env.ANSWERS_FILE ? makeReplies({
  file: env.ANSWERS_FILE, settingsFile: need('ANSWERS_SETTINGS'), lastRunFile: env.ANSWERS_LAST_RUN, key: env.ANSWER_KEY,
  publish: (event) => answerRelays.publish(event), query: (filter) => answerRelays.query(filter, 8_000),
}) : null;
/** Private messages to pledgers whose pledge was earned, from the project account once it is set up */
const notices = env.ANSWER_KEY && env.CLAIM_NOTICES_FILE
  ? makeClaimNotices({ key: env.ANSWER_KEY, scorerUrl: need('SCORER_URL'), appUrl: APP_URL, file: env.CLAIM_NOTICES_FILE, messageToFile: env.MESSAGE_TO_FILE, localRelay: env.LOCAL_RELAY })
  : null;
const replyActions = {
  post: (sent, who) => replies.post(sent.id, sent.text, who),
  skip: (sent, who) => replies.skip(sent.id, who),
  restore: (sent, who) => replies.restore(sent.id, who),
  watch: (sent) => replies.watch(sent),
};

const osmActions = {
  send: (ids, who) => osm.send(ids, who),
  decline: (ids, who) => osm.decide(ids, 'declined', who),
  reopen: (ids, who) => osm.decide(ids, 'reopened', who),
  // A new truck stop that a person added in OpenStreetMap by hand. Nothing is sent from here.
  added: (ids, who) => osm.decide(ids.filter((id) => id.startsWith('atp:')), 'added', who),
};

async function overview() {
  const approved = await testers.list();
  approvedEmails = approved;
  const has = new Set(approved.map((e) => e.toLowerCase()));
  // The newest word counts, so someone declined can be approved later, and removed again.
  const declined = new Map(read(DECLINED).map((d) => [d.email.toLowerCase(), d.declined]));
  const requests = read(REQUESTS).map(({ at, email, area }) => ({ at, email, area }));
  const left = requests.filter((r) => !has.has(r.email.toLowerCase()));
  const asked = new Map(requests.map((r) => [r.email.toLowerCase(), r]));
  const emailed = new Map(read(EMAILED).map((e) => [e.email.toLowerCase(), e.at]));
  keys?.sync(approved);
  const keyList = keys ? keys.overview() : null;
  return {
    waiting: left.filter((r) => !declined.get(r.email.toLowerCase())),
    approved: approved.map((email) => ({
      email, at: asked.get(email.toLowerCase())?.at ?? null, area: asked.get(email.toLowerCase())?.area ?? '', emailed: emailed.get(email.toLowerCase()) ?? null,
      ...(keys && { invite: keys.linkFor(email), keys: keyList.approved.filter((k) => k.email?.toLowerCase() === email.toLowerCase()).length }),
    })),
    keys: keyList,
    declined: left.filter((r) => declined.get(r.email.toLowerCase())),
    feedback: withDone(read(FEEDBACK)),
    photos: PHOTOS ? withReviewed(photosKept().reverse().slice(0, 200)) : null,
    review: PHOTOS ? reviewState() : null,
    message: savedMessage(),
    emailProblem: notifier.problem(),
    copy: readCopy(env.OFFSITE_FILE),
    appUrl: APP_URL, version: VERSION, osm: osm !== null,
    sender: postmark ? `${SENDER.name} <${SENDER.address}>` : null,
    replies: replies ? (({ waiting, mine }) => waiting.length + mine.length)(replies.overview()) : null,
  };
}

/** Each photo says whether it was downloaded for review */
function withReviewed(photos) {
  const reviewed = new Set(read(REVIEWED).flatMap((r) => (Array.isArray(r.ids) ? r.ids : [])));
  return photos.map((p) => ({ ...p, reviewed: reviewed.has(p.id) }));
}

/** The newest word counts here too. */
function withDone(feedback) {
  const done = new Map(read(DONE).map((d) => [d.id, d.done]));
  const answered = Map.groupBy(read(ANSWERED), (a) => a.feedback);
  return feedback.map((f) => ({ ...f, done: done.get(f.id) === true, answers: (answered.get(f.id) ?? []).map(({ at, to, text }) => ({ at, to, text })) }));
}

const mark = (email, declined) => appendFileSync(DECLINED, `${JSON.stringify({ at: new Date().toISOString(), email, declined })}\n`, { mode: 0o600, flush: true });
const actions = {
  approve: async (email) => { await testers.add(email); mark(email, false); },
  remove: async (email) => { await testers.remove(email); mark(email, true); keys?.removeEmail(email); },
  decline: async (email) => mark(email, true),
  restore: async (email) => mark(email, false),
  /** For someone emailed by hand, before the page could do it */
  emailed: async (email) => appendFileSync(EMAILED, `${JSON.stringify({ at: new Date().toISOString(), email, by: 'hand' })}\n`, { mode: 0o600, flush: true }),
};
const keyActions = {
  'keys/approve': (pubkey) => keys.approve(pubkey),
  'keys/decline': (pubkey) => keys.decline(pubkey),
  'keys/remove': (pubkey) => keys.remove(pubkey),
};
const setDone = (id, done) => appendFileSync(DONE, `${JSON.stringify({ at: new Date().toISOString(), id, done })}\n`, { mode: 0o600, flush: true });

/** Email the saved message to someone who can open the app, and note when. Only to them, so the page cannot mail anyone else. */
async function sendInvitation(email) {
  const person = (await overview()).approved.find((p) => p.email.toLowerCase() === email.toLowerCase());
  if (!person) throw new MailError(`${email} cannot open the app, so they were not emailed`);
  const { subject, html, text } = compose(savedMessage(), person, APP_URL);
  const id = await postmark.send({ from: SENDER, replyTo: SENDER, to: person.email, subject, text, html: page(subject, html) });
  appendFileSync(EMAILED, `${JSON.stringify({ at: new Date().toISOString(), email: person.email, subject, id })}\n`, { mode: 0o600, flush: true });
}

/** Email a reply to whoever left this feedback, at the address they gave, and only there. */
async function sendReply(id, reply, alsoDone) {
  const feedback = read(FEEDBACK).find((f) => f.id === id);
  if (!feedback) throw new MailError('There is no such feedback');
  const to = reachBy(feedback.contact)?.email;
  if (!to) throw new MailError('They did not leave an email address');
  const { subject, html, text } = composeReply(feedback, reply);
  const sent = await postmark.send({ from: SENDER, replyTo: SENDER, to, subject, text, html: page(subject, html) });
  appendFileSync(ANSWERED, `${JSON.stringify({ at: new Date().toISOString(), feedback: id, to, text: reply, id: sent })}\n`, { mode: 0o600, flush: true });
  if (alsoDone) setDone(id, true);
}

/** A damaged file must not take the whole page down, so then the original message is used. */
function savedMessage() {
  if (!existsSync(MESSAGE)) return DEFAULT_MESSAGE;
  try {
    const message = JSON.parse(readFileSync(MESSAGE, 'utf8'));
    if (problemIn(message ?? {}) === null) return message;
  } catch { /* said below */ }
  console.error(`${MESSAGE} is damaged, using the original message`);
  return DEFAULT_MESSAGE;
}

function saveMessage({ subject, body }) {
  writeFileSync(`${MESSAGE}.tmp`, JSON.stringify({ subject: subject.trim(), body: body.replace(/\r\n?/g, '\n') }), { mode: 0o600, flush: true });
  renameSync(`${MESSAGE}.tmp`, MESSAGE);
}

const files = Object.fromEntries([['/', 'admin.html', 'text/html; charset=utf-8'], ['/admin.js', 'admin.page.js', 'text/javascript'], ['/message.mjs', 'message.mjs', 'text/javascript'], ['/admin.css', 'admin.css', 'text/css'],
  ['/shell.js', 'shell.page.js', 'text/javascript'],
  // The Nostr and OpenStreetMap sections were pages of their own; their old addresses open the same page.
  ['/osm', 'admin.html', 'text/html; charset=utf-8'], ['/osm.js', 'osm.page.js', 'text/javascript'],
  ['/replies', 'admin.html', 'text/html; charset=utf-8'], ['/replies.js', 'replies.page.js', 'text/javascript']]
  .map(([path, name, type]) => [path, { type, body: readFileSync(new URL(name, import.meta.url)) }]));

createServer(async (req, res) => {
  const answer = (code, body = '', type = 'application/json') => {
    res.writeHead(code, {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    const who = await whoIs(req.headers['cf-access-jwt-assertion'] ?? '');
    // Cloudflare Access may add a query, such as ?__cf_access_message=unauthorized, after a login; routes ignore it.
    const path = new URL(req.url, 'http://x').pathname;
    if (!who) return answer(403, { error: 'Log in through Cloudflare Access' });
    if (req.method === 'GET' && files[path]) return answer(200, files[path].body, files[path].type);
    if (req.method === 'GET' && path === '/list') return answer(200, await overview());
    const photo = req.method === 'GET' && PHOTOS ? PHOTO.exec(path) : null;
    if (photo) return existsSync(join(PHOTOS, `${photo[1]}.jpg`)) ? answer(200, readFileSync(join(PHOTOS, `${photo[1]}.jpg`)), 'image/jpeg') : answer(404, { error: 'Not found' });
    if (req.method === 'POST' && path === '/photos/review' && PHOTOS) {
      // Another site can make a logged-in browser send a form here, but not with this type.
      if (req.headers['content-type'] !== 'application/json') return answer(415, { error: 'Send JSON' });
      const archive = takeForReview(who);
      if (!archive) return answer(409, { error: 'No photos are waiting for review' });
      res.setHeader('content-disposition', `attachment; filename="openfumes-photos-${new Date().toISOString().slice(0, 16).replace(':', '')}.zip"`);
      return answer(200, archive, 'application/zip');
    }
    if (req.method === 'GET' && path === '/osm/list' && osm) return answer(200, await osm.overview());
    if (req.method === 'GET' && path === '/replies/list' && replies) return answer(200, replies.overview());
    if (req.method === 'GET' && path === '/replies/tagged' && replies) return answer(200, await replies.tagged());
    const replyName = req.method === 'POST' && replies && path.startsWith('/replies/') ? path.slice('/replies/'.length) : '';
    const replyAct = Object.hasOwn(replyActions, replyName) ? replyActions[replyName] : null;
    const osmName = req.method === 'POST' && osm && path.startsWith('/osm/') ? path.slice('/osm/'.length) : '';
    const osmAct = Object.hasOwn(osmActions, osmName) ? osmActions[osmName] : null;
    const act = req.method === 'POST' && Object.hasOwn(actions, path.slice(1)) ? actions[path.slice(1)] : null;
    const keyAct = req.method === 'POST' && keys && Object.hasOwn(keyActions, path.slice(1)) ? keyActions[path.slice(1)] : null;
    const finish = req.method === 'POST' && (path === '/done' || path === '/reopen');
    const isMessage = req.method === 'POST' && path === '/message';
    const isSend = req.method === 'POST' && path === '/send' && postmark !== null;
    const isReply = req.method === 'POST' && path === '/reply' && postmark !== null;
    if (!act && !keyAct && !finish && !isMessage && !isSend && !isReply && !osmAct && !replyAct) return answer(404, { error: 'Not found' });
    // Another site can make a logged-in browser send a form here, but not with this type.
    if (req.headers['content-type'] !== 'application/json') return answer(415, { error: 'Send JSON' });
    let body = '';
    for await (const chunk of req) if ((body += chunk).length > (isMessage || isReply || osmAct || replyAct ? 20_000 : 1000)) return answer(413, { error: 'Too long' });
    let sent;
    try { sent = JSON.parse(body); } catch { /* refused below */ }
    if (replyAct) {
      if (!sent || typeof sent !== 'object' || (replyName !== 'watch' && typeof sent.id !== 'string')) return answer(400, { error: 'Send a question' });
      await replyAct(sent, who);
      return answer(200, replies.overview());
    }
    if (osmAct) {
      const ids = sent?.ids;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => typeof id === 'string')) return answer(400, { error: `Choose between 1 and ${MAX_BATCH}` });
      await osmAct([...new Set(ids)], who);
      return answer(200, await osm.overview());
    }
    if (isMessage) {
      const error = problemIn(sent ?? {});
      if (error) return answer(400, { error });
      saveMessage(sent);
      return answer(200, await overview());
    }
    if (isReply) {
      const text = typeof sent?.text === 'string' ? sent.text.replace(/\r\n?/g, '\n').trim() : '';
      if (typeof sent?.id !== 'string' || !text) return answer(400, { error: 'Write a reply first' });
      if (text.length > MAX_REPLY) return answer(400, { error: `Keep it under ${MAX_REPLY} characters` });
      await sendReply(sent.id, text, sent.done === true);
      return answer(200, await overview());
    }
    if (keyAct) {
      if (typeof sent?.pubkey !== 'string' || !KEY.test(sent.pubkey)) return answer(400, { error: 'That is not a key' });
      keyAct(sent.pubkey);
      return answer(200, await overview());
    }
    if (finish) {
      if (!read(FEEDBACK).some((f) => f.id === sent?.id)) return answer(400, { error: 'There is no such feedback' });
      setDone(sent.id, path === '/done');
      return answer(200, await overview());
    }
    let email = sent?.email;
    if (typeof email !== 'string' || email.length > 200 || !EMAIL.test(email = email.trim())) return answer(400, { error: 'That is not an email address' });
    await (isSend ? sendInvitation(email) : act(email));
    return answer(200, await overview());
  } catch (error) {
    if (!(error instanceof CloudflareError) && !(error instanceof MailError)) console.error(error);
    if (error instanceof MailError) console.error(`Could not send an email: ${error.message}`);
    if (error instanceof OsmError || error instanceof MailError) return answer(502, { error: error.message });
    if (error instanceof ReplyError) return answer(400, { error: error.message });
    return answer(502, { error: error instanceof CloudflareError ? `Cloudflare: ${error.message}` : 'Something went wrong. See the log' });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log('Ready');
  notifier.start();
  if (notices) {
    const tell = () => notices.run().then((n) => { if (n > 0) console.log(`Told ${n} pledgers about sats they owe`); }, (error) => console.error(`Pledge messages: ${error.message}`));
    setTimeout(tell, 60_000).unref();
    setInterval(tell, 10 * 60_000).unref();
  }
  if (keys) startKeys();
});

/**
 * Lets in the keys that bring an invitation, within seconds, and asks Cloudflare who is approved by email every few
 * minutes. The first time, it also lets in every key that sent reports before keys were approved.
 */
function startKeys() {
  let seeded = false;
  const emails = () => testers.list().then((list) => { approvedEmails = list; }, (error) => console.error(`Cloudflare: ${error.message}`));
  void emails();
  setInterval(emails, 5 * 60_000).unref();
  setInterval(async () => {
    try {
      if (!seeded) seeded = await keys.seed();
      if (approvedEmails) keys.sync(approvedEmails);
    } catch (error) {
      console.error('Keys:', error);
    }
  }, 5_000).unref();
}
