import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { verifyEvent, type Event } from 'nostr-tools/pure';
import type { AccessView } from './views.js';

// Who may send to this server while it is in beta. The admin page writes the approved keys, one on each line; the relay
// reads the same file. People ask from the app with their key, signed as in NIP-98, and someone emailed an invitation
// sends its code along, so the admin page can approve their key without anyone looking.

const KIND_HTTP_AUTH = 27235;
const MAX_CLOCK_DIFFERENCE_S = 600;
const MAX_REQUESTS_BYTES = 10 * 1024 * 1024;
/**
 * How often one key's asking is kept, counted apart with and without an invitation code, so that someone who asked a
 * few times can still bring the invitation they then got. Later ones change nothing.
 */
const MAX_ASKS_PER_KEY = 5;
const KEY = /^[0-9a-f]{64}$/;

export class AccessRefused extends Error {
  constructor(readonly status: 400 | 503, message: string) {
    super(message);
  }
}

export interface AccessAsk {
  auth: Event;
  contact: string;
  area: string;
  invite: string | null;
}

/** What the signature covers, so it cannot be put on another request */
export function askedHash({ contact, area, invite }: Omit<AccessAsk, 'auth'>): string {
  return createHash('sha256').update(JSON.stringify([contact, area, invite])).digest('hex');
}

/** The lines of a file, read again only when it changes */
function watched<T>(path: string, parse: (text: string) => T): () => T {
  let seen = -1;
  let value = parse('');
  return () => {
    const changed = existsSync(path) ? statSync(path).mtimeMs : 0;
    if (changed !== seen) {
      seen = changed;
      value = parse(changed === 0 ? '' : readFileSync(path, 'utf8'));
    }
    return value;
  };
}

const clean = (value: string, max: number) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, max);

export class Access {
  readonly #approved: (() => Set<string>) | null;
  /** How many requests are kept for each key, without an invitation code and with one */
  readonly #asked: () => Map<string, { plain: number; invited: number }>;
  readonly #requestsPath: string | null;
  readonly #now: () => number;

  /** With no `approvedPath`, everyone may send and nobody needs to ask. */
  constructor({ approvedPath, requestsPath, now }: { approvedPath: string | null; requestsPath: string | null; now: () => number }) {
    this.#now = now;
    this.#requestsPath = approvedPath ? requestsPath : null;
    this.#approved = approvedPath
      ? watched(approvedPath, (text) => new Set(text.split('\n').map((l) => l.trim().split(/\s/)[0]!).filter((k) => KEY.test(k))))
      : null;
    this.#asked = requestsPath
      ? watched(requestsPath, (text) => {
        const asked = new Map<string, { plain: number; invited: number }>();
        for (const line of text.split('\n')) {
          try {
            const { pubkey, invite } = JSON.parse(line) as { pubkey: string; invite?: string };
            const count = asked.get(pubkey) ?? { plain: 0, invited: 0 };
            count[invite ? 'invited' : 'plain'] += 1;
            asked.set(pubkey, count);
          } catch { /* a blank or half-written line */ }
        }
        return asked;
      })
      : () => new Map();
  }

  get open(): boolean {
    return this.#approved === null;
  }

  isApproved(pubkey: string): boolean {
    return this.#approved === null || this.#approved().has(pubkey);
  }

  view(pubkey: string): AccessView {
    return { open: this.open, approved: this.isApproved(pubkey), asked: !this.open && this.#asked().has(pubkey) };
  }

  /** Keeps a request for the admin page. Asking again is kept too, as it may carry an invitation code. */
  ask({ auth, ...asked }: AccessAsk): AccessView {
    const now = this.#now();
    const tag = (name: string) => auth.tags.find((t) => t[0] === name)?.[1];
    if (
      auth.kind !== KIND_HTTP_AUTH || Math.abs(auth.created_at - now) > MAX_CLOCK_DIFFERENCE_S || tag('method') !== 'POST' ||
      !tag('u')?.endsWith('/v1/access') || tag('payload') !== askedHash(asked) || !verifyEvent(auth)
    ) throw new AccessRefused(400, 'That request is not signed, or your clock is off');
    if (!this.#requestsPath) return this.view(auth.pubkey);
    // Anyone can make keys and sign with them, so one key cannot fill the list by asking over and over.
    const invite = asked.invite && /^[A-Za-z0-9_-]{16,64}$/.test(asked.invite) ? asked.invite : null;
    if ((this.#asked().get(auth.pubkey)?.[invite ? 'invited' : 'plain'] ?? 0) >= MAX_ASKS_PER_KEY) return this.view(auth.pubkey);
    if (existsSync(this.#requestsPath) && statSync(this.#requestsPath).size > MAX_REQUESTS_BYTES) {
      console.error('The list of access requests is full');
      throw new AccessRefused(503, 'The server cannot take more requests right now');
    }
    const line = {
      at: new Date(now * 1000).toISOString(), pubkey: auth.pubkey, contact: clean(asked.contact, 200), area: clean(asked.area, 80),
      ...(invite && { invite }),
    };
    appendFileSync(this.#requestsPath, `${JSON.stringify(line)}\n`, { mode: 0o640, flush: true });
    return this.view(auth.pubkey);
  }
}
