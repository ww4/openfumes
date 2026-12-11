import type { Event } from 'nostr-tools/pure';
import { fail } from './tags.js';

/**
 * A one-time pass in an anonymous report: the scorer's signature on the key that signed the report, made without the
 * scorer seeing that key (RFC 9474, RSABSSA-SHA384-PSS-Randomized). It says that a driver in good standing sent this,
 * and nobody can tell which.
 */
export interface Pass {
  /** Which of the scorer's pass keys signed it */
  keyId: string;
  /** 32 random bytes in hex, which the signature covers too */
  salt: string;
  /** base64url, 2048 bits */
  signature: string;
}

/** What the scorer signs, before the salt is put in front */
export function passMessage(pubkey: string): Uint8Array {
  return new TextEncoder().encode(`openfumes pass ${pubkey}`);
}

export function passTag({ keyId, salt, signature }: Pass): string[] {
  return ['pass', keyId, salt, signature];
}

/** The pass in a report, if there is one. */
export function readPass(event: Event): Pass | undefined {
  const tags = event.tags.filter((t) => t[0] === 'pass');
  if (tags.length === 0) return undefined;
  if (tags.length > 1) fail('more than one pass');
  const [, keyId = '', salt = '', signature = ''] = tags[0]!;
  if (!/^[0-9a-f]{16}$/.test(keyId) || !/^[0-9a-f]{64}$/.test(salt) || !/^[A-Za-z0-9_-]{342}$/.test(signature)) fail('bad pass');
  return { keyId, salt, signature };
}
