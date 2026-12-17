import { buildBountyListTemplate } from '@openfumes/protocol';
import { getScorer } from '../api/client.js';
import type { Identity } from '../identity/identity.js';
import { NotPublished, publishNow } from '../outbox/publish.js';
import { changeList, getLists, setLists, type RewardTerms, type WatchList } from './lists.js';

const DAY_S = 86_400;

/**
 * Tell the server what a list pays now: its stations and terms while its reward is on, and no stations once it is off.
 * Throws NotPublished when the server does not answer or take it. Returns the list as stored after sending.
 */
export async function sendReward(identity: Identity, list: WatchList, terms: RewardTerms, now: () => number): Promise<WatchList> {
  const { pubkey: scorer } = await getScorer().catch((error: unknown) => {
    console.warn('Could not ask who the scorer is:', error);
    throw new NotPublished(null);
  });
  // A newer event replaces the one before only if it has a later time.
  const createdAt = Math.max(now(), list.reward.sentAt + 1);
  const on = list.reward.on && list.stations.length > 0;
  const event = await identity.sign(buildBountyListTemplate({
    d: list.id, createdAt, scorer, stations: on ? list.stations.map((s) => s.id) : [],
    startSats: terms.startSats, dailySats: terms.dailySats, maxSats: Math.max(terms.maxSats, terms.startSats),
    afterS: terms.afterDays * DAY_S, capSats: list.reward.capSats, since: list.reward.since ?? createdAt,
  }));
  await publishNow(event);
  return changeList(list.id, (l) => ({ ...l, reward: { ...l.reward, sentAt: createdAt } })) ?? list;
}

/**
 * Change a list on this device, and tell the server when that changes what the list pays. Throws NotPublished when the
 * server does not take it; the change on this device stays, and is sent with the next one.
 */
export async function updateList(identity: Identity | null, id: string, change: (list: WatchList) => WatchList, terms: RewardTerms, now: () => number): Promise<void> {
  const before = getLists().find((l) => l.id === id);
  const after = changeList(id, change);
  if (!before || !after || !identity) return;
  if ((before.reward.on || after.reward.on) && paysDifferently(before, after)) await sendReward(identity, after, terms, now);
}

/** Whether the server needs to hear of a change. The name, for one, never leaves the device. */
const paysDifferently = (a: WatchList, b: WatchList): boolean =>
  a.reward.on !== b.reward.on || a.reward.capSats !== b.reward.capSats || a.stations.map((s) => s.id).join() !== b.stations.map((s) => s.id).join();

/** Take a list off this device, turning its reward off first. */
export async function deleteList(identity: Identity | null, id: string, terms: RewardTerms, now: () => number): Promise<void> {
  const list = getLists().find((l) => l.id === id);
  if (list?.reward.on && identity) await sendReward(identity, { ...list, reward: { ...list.reward, on: false } }, terms, now);
  setLists(getLists().filter((l) => l.id !== id));
}

/** Send every list with its reward on again, after the terms changed. */
export async function resendAll(identity: Identity, terms: RewardTerms, now: () => number): Promise<void> {
  for (const list of getLists().filter((l) => l.reward.on)) await sendReward(identity, list, terms, now);
}

/** In words, what a list pays, for showing beside it */
export function describeTerms(terms: RewardTerms): string {
  const days = terms.afterDays === 1 ? 'a day' : `${terms.afterDays} days`;
  return `The first driver to report a price at one of these stations after ${days} without one gets ${terms.startSats} sats, ` +
    `${terms.dailySats} more for each day after that, up to ${terms.maxSats} at one station.`;
}
