import { MAX_OBSERVED_AGE_S } from '@openfumes/scoring';
import { whenPrinted } from './receipt.js';
import type { Scanned } from './understand.js';

/** When the prices in a photo were seen, or why they cannot be used. */
export function whenSeen(scanned: Exclude<Scanned, { kind: 'nothing' }>, now: number): { at: number } | { problem: string } {
  // A photo from the future means that the camera's clock was wrong.
  const taken = Math.min(now, scanned.takenAt ?? now);
  if (scanned.kind === 'receipt' && scanned.receipt.printed === null) return { problem: 'The date on this receipt could not be read. Try again closer up.' };
  const at = scanned.kind !== 'receipt' ? taken : whenPrinted(scanned.receipt.printed!, taken);
  if (at === null) return { problem: 'The date on this receipt is in the future, so its price cannot be used.' };
  if (now - at >= MAX_OBSERVED_AGE_S) return { problem: `This ${scanned.kind === 'receipt' ? 'receipt' : 'photo'} is more than a day old, so its prices cannot be used.` };
  return { at };
}
