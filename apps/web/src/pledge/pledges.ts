import { buildPledgeTemplate, KIND_DELETION, KIND_PLEDGE, type Fuel, type StationId } from '@openfumes/protocol';
import type { Identity } from '../identity/identity.js';
import { publish, publishNow } from '../outbox/publish.js';

const DAY_S = 86_400;

/** Promise sats to whoever first reports a price at a station. Throws NotPublished when no relay takes it. */
export async function publishPledge(
  identity: Identity,
  input: { stationId: StationId; lat: number; lon: number; fuel: Fuel | null; sats: number; days: number; stationName?: string },
  now: () => number,
): Promise<void> {
  const createdAt = now();
  const { stationId, lat, lon, fuel, sats, days, stationName } = input;
  const event = await identity.sign(buildPledgeTemplate({ stationId, lat, lon, fuel, sats, createdAt, stationName, expiresAt: createdAt + days * DAY_S }));
  await publishNow(event);
}

/** Take back a pledge nobody has won yet. Throws when no relay takes the request. */
export async function cancelPledge(identity: Identity, pledgeId: string, now: () => number): Promise<void> {
  const event = await identity.sign({ kind: KIND_DELETION, created_at: now(), content: '', tags: [['e', pledgeId], ['k', String(KIND_PLEDGE)]] });
  if (!(await publish(event))) throw new Error('No relay took the request');
}
