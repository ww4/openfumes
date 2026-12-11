import { verifyEvent, type Event } from 'nostr-tools/pure';
import { OLD_KINDS } from './kinds.js';
import type { Result } from './types.js';

/** Thrown by the readers below and turned into a failed Result by `parseEvent`. */
class ParseError extends Error {}

export function fail(message: string): never {
  throw new ParseError(message);
}

/** Check the signature and kind, which may be the number that events of this kind had before, then run `read`. Any `fail` inside it becomes `{ ok: false }`. */
export function parseEvent<T>(event: Event, kind: number, read: () => T): Result<T> {
  try {
    if (!verifyEvent(event)) fail('bad signature');
    if (event.kind !== kind && OLD_KINDS[event.kind] !== kind) fail(`kind is not ${kind}`);
    return { ok: true, value: read() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.message };
    throw e;
  }
}

/** The value of a tag that must appear exactly once. */
export function one(event: Event, name: string): string {
  const found = event.tags.filter((t) => t[0] === name);
  if (found.length !== 1) fail(`expected one ${name} tag, found ${found.length}`);
  return found[0]?.[1] ?? fail(`${name} tag has no value`);
}

export function integer(text: string | undefined, what: string): number {
  if (text === undefined || !/^(0|[1-9][0-9]{0,14})$/.test(text)) fail(`${what} is not a whole number`);
  return Number(text);
}

const GEOHASH = /^[0-9b-hjkmnp-z]{6}$/;

export function geohashTag(event: Event): string {
  const g = one(event, 'g');
  return GEOHASH.test(g) ? g : fail('g is not a six-character geohash');
}

/** A 32-byte lowercase hex value: an event id or a public key. */
export function hex64(text: string | undefined, what: string): string {
  return text !== undefined && /^[0-9a-f]{64}$/.test(text) ? text : fail(`${what} is not 64 hex digits`);
}

/** The `amount` tag: a whole number of sats, at least one. */
export function sats(event: Event): number {
  return integer(one(event, 'amount'), 'amount') || fail('amount is zero');
}
