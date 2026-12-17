// Emails the person who runs this copy about new requests for access and new feedback, through mail.mjs.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const EVERY_MS = 60_000;
/** A copy goes out every night, so one this old means that a night was missed */
const COPY_OLD_MS = 30 * 3_600_000;
const REMIND_MS = 24 * 3_600_000;

/** The last copy outside the server, and whether it is too old. Null when none was ever set up. */
export function readCopy(file, now = Date.now()) {
  if (!file || !existsSync(file)) return null;
  let at = null;
  try { at = JSON.parse(readFileSync(file, 'utf8')).at; } catch { /* as if it were old */ }
  return { at, old: !(now - Date.parse(at) < COPY_OLD_MS) };
}

/**
 * `lists` returns each list as it is now, oldest first. How many of each were reported is kept in `file`, and only goes
 * up once the email is on its way, so one that fails is tried again.
 */
export function makeNotifier({ mailer, from, to, file, lists, page, copy = () => null, review = () => null, now = Date.now }) {
  let problem = to ? null : 'No address is set. Run openfumes-admin-setup again.';

  const send = (subject, text) => mailer.send({ from: { address: from, name: 'OpenFumes' }, to, subject, text });

  let warnedAt = -Infinity;
  /** Send an email a day while the copies outside the server are not going out. */
  async function checkCopy() {
    const last = copy();
    if (!to || !last?.old || now() - warnedAt < REMIND_MS) return;
    try {
      await send('OpenFumes: the backup did not go out', `The last copy at Cloudflare is from ${last.at ?? 'an unknown time'}. The server itself still works.\n\nOn the server, this says why:\n\njournalctl -u openfumes-offsite -n 30`);
      warnedAt = now();
    } catch (error) {
      console.error(`Could not send an email: ${error.message}`);
    }
  }

  /**
   * Send one email when photos that the app read wrong are ready for review: a batch is enough, or some have waited
   * long. Not again until a review has taken them and the next batch is ready. `review` gives `{ due, count }`, or null.
   */
  async function checkReview() {
    const waiting = review();
    if (!to || !waiting) return;
    const reviewFile = `${file}.review`;
    const mailed = existsSync(reviewFile) && JSON.parse(readFileSync(reviewFile, 'utf8')).mailed === true;
    if (!waiting.due) {
      if (mailed) writeFileSync(reviewFile, JSON.stringify({ mailed: false }), { mode: 0o600 });
      return;
    }
    if (mailed) return;
    try {
      await send(`OpenFumes: ${waiting.count} photos are ready for the reader`, [
        `Testers sent ${waiting.count} photos that the app read wrong. They are ready to be reviewed, so the reader can learn from them.`,
        `Download them from the admin page${page ? ` (${page})` : ''} with "Download for review", and hand the file to whoever improves the reader. That marks them reviewed, and the count starts again.`,
        'Each photo is still deleted 90 days after it was sent.',
      ].join('\n\n'));
    } catch (error) {
      console.error(`Could not send an email: ${error.message}`);
      return;
    }
    writeFileSync(reviewFile, JSON.stringify({ mailed: true }), { mode: 0o600 });
  }

  /** Send one email about everything new, if there is anything. */
  async function check() {
    if (!to) return;
    const seen = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const now = { requests: lists.requests(), feedback: lists.feedback() };
    const requests = now.requests.slice(seen.requests ?? 0);
    const feedback = now.feedback.slice(seen.feedback ?? 0);
    if (requests.length + feedback.length === 0) return;
    const count = (n, one, many) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]);
    const subject = `OpenFumes: ${[...count(feedback.length, 'new feedback message', 'new feedback messages'), ...count(requests.length, 'new beta request', 'new beta requests')].join(', ')}`;
    const parts = [
      ...feedback.map((f) => `Feedback${f.contact ? ` from ${f.contact}` : ''}:\n\n${f.message}${f.device ? `\n\n(${f.device})` : ''}`),
      ...requests.map((r) => `Wants to join: ${r.email}${r.area ? `, ${r.area}` : ''}`),
      ...(page ? [`Answer them at ${page}`] : []),
    ];
    try {
      await send(subject, parts.join('\n\n----\n\n'));
    } catch (error) {
      problem = error.message;
      console.error(`Could not send an email: ${error.message}`);
      return;
    }
    problem = null;
    writeFileSync(`${file}.tmp`, JSON.stringify({ requests: now.requests.length, feedback: now.feedback.length }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  return {
    check,
    checkCopy,
    checkReview,
    /** What keeps emails from being sent, or null */
    problem: () => problem,
    start: () => {
      const next = () => check().then(checkCopy).then(checkReview).catch((error) => console.error(error)).finally(() => setTimeout(next, EVERY_MS));
      void next();
    },
  };
}
