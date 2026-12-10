import { buildMoveTemplate } from '@openfumes/protocol';
import { getClaims, getPledges, getReporter } from '../api/client.js';
import { unixNow } from '../format.js';
import { publish } from '../outbox/publish.js';
import type { Identity } from './identity.js';

const CHECKS = 10;
const CHECK_MS = 1000;

/** What a key has on it that would be worth moving. */
export interface Holdings {
  points: number;
  accepted: number;
  /** Pledges won and not yet paid */
  winnings: number;
  /** Open pledges, and claims still to pay */
  pledges: number;
}

/** Look up what an earlier key holds. Null when there is nothing to move, or it has moved already. */
export async function holdingsOf(pubkey: string): Promise<Holdings | null> {
  const [reporter, won, owed, open] = await Promise.all([
    getReporter(pubkey), getClaims({ reporter: pubkey }), getClaims({ pledger: pubkey }), getPledges({ pledger: pubkey }),
  ]);
  const { movedTo, points, accepted } = reporter.data;
  const unpaid = (claims: { status: string }[]) => claims.filter((c) => c.status !== 'paid').length;
  const holdings = { points, accepted, winnings: unpaid(won.data), pledges: open.data.length + unpaid(owed.data) };
  const isEmpty = accepted === 0 && won.data.length === 0 && owed.data.length === 0 && open.data.length === 0;
  return movedTo !== null || isEmpty ? null : holdings;
}

/**
 * Move everything in OpenFumes from one key to another, by having both sign it. Resolves once the scorer has made the
 * move. Throws when a relay does not take both halves, or the scorer does not act on them.
 */
export async function moveAccount(from: Identity, to: Identity, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const keys = { from: from.pubkey, to: to.pubkey };
  const createdAt = unixNow();
  // Signed before either is sent, so declining in a Nostr extension leaves nothing half done.
  const halves = [
    await from.sign(buildMoveTemplate({ ...keys, signedBy: 'from' }, createdAt)),
    await to.sign(buildMoveTemplate({ ...keys, signedBy: 'to' }, createdAt)),
  ];
  for (const half of halves) {
    if (!(await publish(half))) throw new Error('No relay took the move');
  }
  for (let i = 0; i < CHECKS; i++) {
    const { data, fromCache } = await getReporter(from.pubkey);
    if (!fromCache && data.movedTo === to.pubkey) return;
    await wait(CHECK_MS);
  }
  throw new Error('The scorer did not make the move');
}
