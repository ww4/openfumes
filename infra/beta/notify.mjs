// Emails the person who runs this copy about new requests for access and new feedback, through Cloudflare. Emails to
// an address that is verified in the same account are free there.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const EVERY_MS = 60_000;
const TIMEOUT_MS = 15_000;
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
export function makeNotifier({ account, token, from, to, file, lists, page, copy = () => null, now = Date.now, api = 'https://api.cloudflare.com/client/v4', fetch: ask = fetch }) {
  let problem = to ? null : 'No address is set. Run openfumes-admin-setup again.';

  async function send(subject, text) {
    const res = await ask(`${api}/accounts/${account}/email/sending/send`, {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: { address: from, name: 'OpenFumes' }, to, subject, text }),
    }).catch(() => null);
    const answer = await res?.json().catch(() => null);
    if (!answer?.success) throw new Error(answer?.errors?.[0]?.message ?? 'Cloudflare did not answer');
  }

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
      problem = `Cloudflare: ${error.message}`;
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
    /** What keeps emails from being sent, or null */
    problem: () => problem,
    start: () => {
      const next = () => check().then(checkCopy).catch((error) => console.error(error)).finally(() => setTimeout(next, EVERY_MS));
      void next();
    },
  };
}
