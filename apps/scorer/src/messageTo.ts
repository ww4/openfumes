import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, statSync } from 'node:fs';
import { verifyEvent, type Event } from 'nostr-tools/pure';

// Where someone wants the private messages about their pledges, when that is not the key they pledge with: a key the
// app made for them reads no messages anywhere. The key pledging asks for it, signed as in NIP-98, and only the admin
// page's messages read it back. Nothing here can be asked which key goes with which, and it is never published, so the
// two keys are linked only in this file.

const KIND_HTTP_AUTH = 27235;
const MAX_CLOCK_DIFFERENCE_S = 600;
const MAX_BYTES = 5 * 1024 * 1024;
const KEY = /^[0-9a-f]{64}$/;

export class MessageToRefused extends Error {
  constructor(readonly status: 400 | 503, message: string) {
    super(message);
  }
}

export function messageToHash(to: string | null): string {
  return createHash('sha256').update(JSON.stringify([to])).digest('hex');
}

export class MessageTo {
  readonly #path: string | null;
  readonly #now: () => number;

  constructor({ path, now }: { path: string | null; now: () => number }) {
    this.#path = path;
    this.#now = now;
  }

  get enabled(): boolean {
    return this.#path !== null;
  }

  /** Sets, or with null clears, where messages for the signing key go. */
  set(auth: Event, to: string | null): void {
    const now = this.#now();
    const tag = (name: string) => auth.tags.find((t) => t[0] === name)?.[1];
    if (to !== null && !KEY.test(to)) throw new MessageToRefused(400, 'That is not a key');
    if (
      auth.kind !== KIND_HTTP_AUTH || Math.abs(auth.created_at - now) > MAX_CLOCK_DIFFERENCE_S || tag('method') !== 'POST' ||
      !tag('u')?.endsWith('/v1/message-to') || tag('payload') !== messageToHash(to) || !verifyEvent(auth)
    ) throw new MessageToRefused(400, 'That request is not signed, or your clock is off');
    if (!this.#path) throw new MessageToRefused(503, 'This server sends no messages');
    if (existsSync(this.#path) && statSync(this.#path).size > MAX_BYTES) throw new MessageToRefused(503, 'The server cannot take more of these right now');
    appendFileSync(this.#path, `${JSON.stringify({ at: now, pubkey: auth.pubkey, to })}\n`, { mode: 0o640, flush: true });
  }
}
