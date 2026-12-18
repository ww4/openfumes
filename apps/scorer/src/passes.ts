import { constants, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, verify } from 'node:crypto';
import { passMessage, type Pass } from '@openfumes/protocol';
import { PASS_DAYS_WINDOW_S, PASS_MIN_DAYS, PASS_PERIOD_S, PASSES_PER_PERIOD } from '@openfumes/scoring';
import { verifyEvent, type Event } from 'nostr-tools/pure';
import type { Db } from './db.js';
import type { PassKeyView, PassesView } from './views.js';

// One-time passes for anonymous reports. Someone asks for them by name, with keys hidden in a way only they can undo.
// The scorer signs without seeing the keys, so when one turns up in a report it knows the pass is its own and not
// whose it was. It is the idea behind Privacy Pass (RFC 9576), with the signatures of RFC 9474.

const KIND_HTTP_AUTH = 27235;
const MAX_CLOCK_DIFFERENCE_S = 600;
const BYTES = 256; // 2048 bits

export class PassRefused extends Error {
  constructor(readonly status: 400 | 403 | 429, message: string) {
    super(message);
  }
}

interface KeyRow { id: string; spki: string; pkcs8: string; valid_from: number; valid_until: number }

export class PassBook {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  /** The keys whose passes are good now, newest first. Everyone must see the same ones, so this is public. */
  keys(): PassKeyView[] {
    this.#current();
    const rows = this.#db.prepare('SELECT id, spki, valid_from, valid_until FROM pass_keys WHERE valid_until > ? ORDER BY valid_from DESC').all(this.#now()) as KeyRow[];
    return rows.map(({ id, spki, valid_from: from, valid_until: until }) => ({ id, spki, from, until }));
  }

  /** Whether the scorer signed this pass for this key, and it was good at that time. */
  isGenuine({ keyId, salt, signature }: Pass, pubkey: string, at: number): boolean {
    const row = this.#db.prepare('SELECT * FROM pass_keys WHERE id = ?').get(keyId) as KeyRow | undefined;
    if (!row || at < row.valid_from || at >= row.valid_until) return false;
    const key = createPublicKey({ key: Buffer.from(row.spki, 'base64'), format: 'der', type: 'spki' });
    const signed = Buffer.concat([Buffer.from(salt, 'hex'), passMessage(pubkey)]);
    return verify('sha384', signed, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 }, Buffer.from(signature, 'base64url'));
  }

  /**
   * Sign hidden keys for someone in good standing. `auth` proves who asks (as in NIP-98) and covers what they ask for.
   * `keysOf` gives every key a person has used. Asking again for the same ones gives the same answer and costs nothing,
   * for when the first answer got lost.
   */
  issue(auth: Event, keyId: string, blinded: string[], keysOf: (pubkey: string) => string[], mayHave: (keys: string[]) => boolean = () => true): PassesView {
    const now = this.#now();
    const asked = createHash('sha256').update(JSON.stringify([keyId, blinded])).digest('hex');
    const tag = (name: string) => auth.tags.find((t) => t[0] === name)?.[1];
    if (
      auth.kind !== KIND_HTTP_AUTH || Math.abs(auth.created_at - now) > MAX_CLOCK_DIFFERENCE_S || tag('method') !== 'POST' ||
      !tag('u')?.endsWith('/v1/passes') || tag('payload') !== asked || !verifyEvent(auth)
    ) throw new PassRefused(400, 'That request is not signed, or your clock is off');

    const key = this.#current();
    if (key.id !== keyId) throw new PassRefused(400, 'That key is no longer used. Try again');
    const messages = blinded.map((b) => Buffer.from(b, 'base64url'));
    if (messages.length === 0 || messages.some((m) => m.length !== BYTES) || new Set(blinded).size !== blinded.length) throw new PassRefused(400, 'Those are not passes to sign');

    const keys = keysOf(auth.pubkey);
    if (keys.some((k) => this.#db.prepare('SELECT 1 FROM blocked WHERE id = ?').get(k))) throw new PassRefused(403, 'This server gives no passes to this account');
    if (!mayHave(keys)) throw new PassRefused(403, 'Passes are for beta testers. Ask for access in the app');
    const days = this.daysReported(keys);
    if (days < PASS_MIN_DAYS) throw new PassRefused(403, `Report prices on ${PASS_MIN_DAYS} different days first. You have ${days}.`);

    const marks = keys.map(() => '?').join(',');
    this.#db.transaction(() => {
      const known = this.#db.prepare(`SELECT 1 FROM pass_requests WHERE asked = ? AND pubkey IN (${marks})`).get(asked, ...keys);
      if (known) return;
      const used = this.#db.prepare(`SELECT coalesce(sum(count), 0) FROM pass_requests WHERE pubkey IN (${marks}) AND at > ?`).pluck().get(...keys, now - PASS_PERIOD_S) as number;
      const left = PASSES_PER_PERIOD - used;
      if (blinded.length > left) throw new PassRefused(429, left > 0 ? `You can get ${left} more this week` : 'You have had your passes for this week');
      this.#db.prepare('INSERT INTO pass_requests (pubkey, at, count, asked) VALUES (?, ?, ?, ?)').run(auth.pubkey, now, blinded.length, asked);
    })();

    const secret = createPrivateKey({ key: Buffer.from(key.pkcs8, 'base64'), format: 'der', type: 'pkcs8' });
    return { keyId, signatures: messages.map((m) => blindSign(secret, m).toString('base64url')) };
  }

  /** On how many different days a person lately had a report accepted. Anyone can count this from the public reports. */
  daysReported(keys: string[]): number {
    const marks = keys.map(() => '?').join(',');
    const since = this.#now() - PASS_DAYS_WINDOW_S;
    return this.#db.prepare(`
      SELECT count(*) FROM (
        SELECT created_at / 86400 FROM reports r WHERE pubkey IN (${marks}) AND created_at > ? AND anonymous = 0
          AND EXISTS (SELECT 1 FROM line_results l WHERE l.report_id = r.id AND l.accepted = 1)
        UNION SELECT created_at / 86400 FROM charge_reports WHERE pubkey IN (${marks}) AND created_at > ?
      )`).pluck().get(...keys, since, ...keys, since) as number;
  }

  /**
   * This month's key, made when first needed. Passes last until the end of the next month. One key for everyone for a
   * whole month, because the crowd someone hides in is everyone with a pass from the same key.
   */
  #current(): KeyRow {
    const now = this.#now();
    const date = new Date(now * 1000);
    const month = (ahead: number) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + ahead) / 1000;
    const find = this.#db.prepare('SELECT * FROM pass_keys WHERE valid_from = ?');
    const found = find.get(month(0)) as KeyRow | undefined;
    if (found) return found;
    const pair = generateKeyPairSync('rsa', { modulusLength: BYTES * 8 });
    const spki = pair.publicKey.export({ format: 'der', type: 'spki' });
    this.#db.transaction(() => {
      this.#db.prepare('INSERT OR IGNORE INTO pass_keys (id, spki, pkcs8, valid_from, valid_until) VALUES (?, ?, ?, ?, ?)').run(
        createHash('sha256').update(spki).digest('hex').slice(0, 16), spki.toString('base64'),
        pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), month(0), month(2),
      );
      // Who asked is only needed for the limit, and for giving a lost answer again.
      this.#db.prepare('DELETE FROM pass_requests WHERE at < ?').run(now - 2 * PASS_PERIOD_S);
    })();
    return find.get(month(0)) as KeyRow;
  }
}

/** RFC 9474, section 4.3: the plain RSA operation, checked so that a fault cannot give the key away. */
function blindSign(key: ReturnType<typeof createPrivateKey>, message: Buffer): Buffer {
  const { n } = key.export({ format: 'jwk' });
  if (message.compare(Buffer.from(n!, 'base64url')) >= 0) throw new PassRefused(400, 'Those are not passes to sign');
  // OpenSSL blinds this operation itself, and checks the result against the public key.
  return privateDecrypt({ key, padding: constants.RSA_NO_PADDING }, message);
}
