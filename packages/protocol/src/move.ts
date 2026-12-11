import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_MOVE } from './kinds.js';
import { fail, hex64, parseEvent, topicTag } from './tags.js';
import type { Result } from './types.js';

/**
 * One half of an account move. The old key signs that it moves `to` the new one, and the new key signs that it takes
 * over `from` the old one. Only both together move anything, so nobody can take an account or be given one.
 */
export interface MoveHalf {
  from: string;
  to: string;
  signedBy: 'from' | 'to';
}

export function buildMoveTemplate({ from, to, signedBy }: MoveHalf, createdAt: number): EventTemplate {
  const other = signedBy === 'from' ? ['p', to, '', 'to'] : ['p', from, '', 'from'];
  const alt = signedBy === 'from' ? 'Moving my OpenFumes account to another key' : 'Taking over my OpenFumes account from another key';
  return { kind: KIND_MOVE, created_at: createdAt, content: '', tags: [other, topicTag, ['alt', alt]] };
}

export function parseMove(event: Event): Result<MoveHalf> {
  return parseEvent(event, KIND_MOVE, () => {
    const keys = event.tags.filter((t) => t[0] === 'p');
    if (keys.length !== 1) fail(`expected one p tag, found ${keys.length}`);
    const other = hex64(keys[0]?.[1], 'the other key');
    if (other === event.pubkey) fail('a key cannot move to itself');
    const marker = keys[0]?.[3];
    if (marker === 'to') return { from: event.pubkey, to: other, signedBy: 'from' as const };
    if (marker === 'from') return { from: other, to: event.pubkey, signedBy: 'to' as const };
    return fail('the p tag is not marked to or from');
  });
}
