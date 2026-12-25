// The keys that may send to the server while it is in beta, for the admin page. A key gets in three ways: someone asks
// from the app and is approved here; someone approved by email opens their invitation link in the app, which sends its
// code with the key; or the key had already sent reports before keys were approved at all.
//
// approved.txt has one key on each line, for the relay and the scorer, and nothing else, so it may be read by both.
// What is known about each key (its email or contact) stays in the admin's own files.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';

const KEY = /^[0-9a-f]{64}$/;
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** A key as people see it, npub1… (NIP-19, which is bech32). Written out here, as this file runs without packages. */
export function npub(hex) {
  const bytes = Buffer.from(hex, 'hex');
  const words = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) words.push((acc >> (bits -= 5)) & 31);
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const polymod = (values) => {
    let chk = 1;
    for (const v of values) {
      const top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if ((top >> i) & 1) chk ^= g; });
    }
    return chk;
  };
  const hrp = 'npub';
  const expanded = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join('')}`;
}
/** An invitation lets in this many keys: a phone, a tablet, and one more */
export const KEYS_PER_INVITE = 3;

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; }
});
const lower = (email) => email.toLowerCase();

/** The lines of a file that only grows, read again only when it has changed. It is looked at every few seconds. */
function growing(file) {
  let seen = '';
  let lines = [];
  return () => {
    const stat = existsSync(file) ? statSync(file) : null;
    const now = stat ? `${stat.size} ${stat.mtimeMs}` : '';
    if (now !== seen) {
      seen = now;
      lines = read(file);
    }
    return lines;
  };
}

export function makeKeys({ approvedFile, logFile, requestsFile, invitesFile, appUrl, scorerUrl, fetch = globalThis.fetch, now = () => new Date() }) {
  const asked = growing(requestsFile);
  const note = (entry) => appendFileSync(logFile, `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`, { mode: 0o600, flush: true });

  /** The newest word about each key */
  function states() {
    const state = new Map();
    for (const entry of read(logFile)) if (KEY.test(entry.pubkey)) state.set(entry.pubkey, { ...state.get(entry.pubkey), ...entry });
    return state;
  }

  /** Writes the list the relay and the scorer read, only when it changes, and so that they never see half of it */
  function publish() {
    const keys = [...states().values()].filter((s) => s.state === 'approved').map((s) => s.pubkey).sort();
    const text = keys.map((k) => `${k}\n`).join('');
    if (existsSync(approvedFile) && readFileSync(approvedFile, 'utf8') === text) return;
    writeFileSync(`${approvedFile}.tmp`, text, { mode: 0o644, flush: true });
    renameSync(`${approvedFile}.tmp`, approvedFile);
  }

  const invites = () => (existsSync(invitesFile) ? JSON.parse(readFileSync(invitesFile, 'utf8')) : {});

  /** The link in someone's invitation, made the first time it is needed */
  function linkFor(email) {
    const all = invites();
    if (!all[lower(email)]) {
      all[lower(email)] = randomBytes(16).toString('base64url');
      writeFileSync(`${invitesFile}.tmp`, JSON.stringify(all), { mode: 0o600, flush: true });
      renameSync(`${invitesFile}.tmp`, invitesFile);
    }
    return `${appUrl.replace(/\/$/, '')}/#invite=${all[lower(email)]}`;
  }

  /** Requests from the app, newest last, one for each key */
  const requests = () => [...new Map(asked().filter((r) => KEY.test(r.pubkey)).map((r) => [r.pubkey, r])).values()];

  /**
   * Lets in the keys that came with the invitation of someone approved by email. `emails` are those who are approved now,
   * so an invitation stops working when its person is removed.
   */
  function sync(emails) {
    const approvedEmails = new Set(emails.map(lower));
    const byCode = new Map(Object.entries(invites()).filter(([email]) => approvedEmails.has(email)).map(([email, code]) => [code, email]));
    const state = states();
    let changed = false;
    for (const request of asked()) {
      const email = request.invite && byCode.get(request.invite);
      if (!email || !KEY.test(request.pubkey) || state.get(request.pubkey)?.state === 'approved') continue;
      // Removed or turned down here, a key does not get back in with an old invitation.
      if (state.has(request.pubkey)) continue;
      const used = [...state.values()].filter((s) => s.email === email && s.via === 'invite').length;
      if (used >= KEYS_PER_INVITE) continue;
      const entry = { pubkey: request.pubkey, state: 'approved', via: 'invite', email };
      note(entry);
      state.set(request.pubkey, entry);
      changed = true;
    }
    if (changed || !existsSync(approvedFile)) publish();
  }

  /** The first time: every key that has sent a report is let in, since only testers could open the app until now. */
  async function seed() {
    if (existsSync(logFile)) return true;
    const res = await fetch(`${scorerUrl}/v1/export/reports.ndjson?countries=all`).catch(() => null);
    if (!res?.ok) return false;
    const keys = new Set();
    for (const line of (await res.text()).split('\n')) {
      try {
        const { event } = JSON.parse(line);
        // An anonymous report comes from a key used once.
        if (KEY.test(event.pubkey) && !event.tags.some((t) => t[0] === 'pass')) keys.add(event.pubkey);
      } catch { /* a blank line */ }
    }
    for (const pubkey of keys) note({ pubkey, state: 'approved', via: 'reported' });
    if (keys.size === 0) note({ pubkey: '', state: 'started' });
    publish();
    return true;
  }

  function set(pubkey, state, more = {}) {
    if (!KEY.test(pubkey)) throw new Error('Not a key');
    note({ pubkey, state, ...more });
    publish();
  }

  /** What the admin page shows */
  function overview() {
    const state = states();
    const asked = new Map(requests().map((r) => [r.pubkey, r]));
    const row = (pubkey) => {
      const s = state.get(pubkey);
      const r = asked.get(pubkey);
      return { pubkey, npub: npub(pubkey), asked: r?.at ?? null, contact: r?.contact ?? '', area: r?.area ?? '', via: s?.via ?? null, email: s?.email ?? null, at: s?.at ?? null };
    };
    // A request that came with an invitation is handled by sync(); one whose invitation did not count waits here.
    const waiting = requests().filter((r) => !state.has(r.pubkey)).map((r) => row(r.pubkey));
    const pick = (wanted) => [...state.values()].filter((s) => s.state === wanted).map((s) => row(s.pubkey));
    return { waiting, approved: pick('approved'), declined: pick('declined') };
  }

  return {
    linkFor, sync, seed, overview,
    approve: (pubkey) => set(pubkey, 'approved', { via: 'request' }),
    decline: (pubkey) => set(pubkey, 'declined'),
    remove: (pubkey) => set(pubkey, 'declined', { removed: true }),
    /** Every key let in by this person's invitation, when they are removed */
    removeEmail: (email) => {
      for (const s of states().values()) if (s.state === 'approved' && s.email && lower(s.email) === lower(email)) set(s.pubkey, 'declined', { removed: true });
    },
  };
}
