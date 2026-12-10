import { AGING_S, FRESH_S, STALE_S } from './constants.js';
import type { Freshness } from './types.js';

export function freshness(observedAt: number, now: number): Freshness {
  const age = now - observedAt;
  if (age < FRESH_S) return 'fresh';
  if (age < AGING_S) return 'aging';
  if (age < STALE_S) return 'stale';
  return 'expired';
}
