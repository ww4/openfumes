import { buildPledgeTemplate, KIND_DELETION, KIND_PLEDGE, type Fuel, type PledgeFacility, type StationId } from '@openfumes/protocol';
import { getScorer } from '../api/client.js';
import type { Identity } from '../identity/identity.js';
import { NotPublished, publish, publishNow } from '../outbox/publish.js';

const DAY_S = 86_400;

/**
 * Promise sats to whoever first reports a price at a station, or with `facility`, to the driver whose answer settles it. The pledge names this server's scorer, so that no other
 * server that comes to see it picks a winner too. Throws NotPublished when the server does not answer or take it.
 */
export async function publishPledge(
  identity: Identity,
  input: { stationId: StationId; lat: number; lon: number; fuel: Fuel | null; facility?: PledgeFacility | null; sats: number; days: number; stationName?: string },
  now: () => number,
): Promise<void> {
  const { pubkey: scorer } = await getScorer().catch((error: unknown) => {
    console.warn('Could not ask who the scorer is:', error);
    throw new NotPublished(null);
  });
  const createdAt = now();
  const { stationId, lat, lon, fuel, facility = null, sats, days, stationName } = input;
  const event = await identity.sign(buildPledgeTemplate({ stationId, lat, lon, scorer, fuel, facility, sats, createdAt, stationName, expiresAt: createdAt + days * DAY_S }));
  await publishNow(event);
}

/** Take back a pledge nobody has won yet. Throws when no relay takes the request. */
export async function cancelPledge(identity: Identity, pledgeId: string, now: () => number): Promise<void> {
  const event = await identity.sign({ kind: KIND_DELETION, created_at: now(), content: '', tags: [['e', pledgeId], ['k', String(KIND_PLEDGE)]] });
  if (!(await publish(event))) throw new Error('No relay took the request');
}
