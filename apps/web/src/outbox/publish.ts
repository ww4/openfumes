import type { Event } from 'nostr-tools/pure';
import { SimplePool } from 'nostr-tools/pool';
import { config } from '../config.js';

const pool = new SimplePool();
// The default is 3 seconds, too short for a phone whose connection has just woken up.
pool.maxWaitForConnection = 10_000;
const TRIES = 3;
const PAUSE_MS = 1500;

/** Why an event was not stored. `refusal` is what the relay said, or null when no relay answered. */
export class NotPublished extends Error {
  constructor(readonly refusal: string | null) {
    super(refusal ?? 'No relay answered');
  }
}

/** Send an event to the given relays. True once any of them has stored it. */
export async function publishTo(urls: string[], event: Event): Promise<boolean> {
  return Promise.any(pool.publish(urls, event)).then(
    () => true,
    () => false,
  );
}

/**
 * Send an event to the app's relays. `apart` uses a connection of its own, so that a relay does not see an anonymous
 * report come in beside what the person sends by name.
 */
export async function publish(event: Event, apart = false): Promise<boolean> {
  if (!apart) return publishTo(config.relayUrls, event);
  const own = new SimplePool();
  own.maxWaitForConnection = 10_000;
  try {
    return await Promise.any(own.publish(config.relayUrls, event)).then(() => true, () => false);
  } finally {
    own.destroy();
  }
}

/**
 * Send an event that someone is waiting for, trying again while no relay answers. It is the same event each time, so a
 * relay that did get it stores it once. Throws NotPublished.
 */
export async function publishNow(
  event: Event,
  send: (event: Event) => Promise<unknown> = (e) => Promise.any(pool.publish(config.relayUrls, e)),
  wait = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await send(event);
      return;
    } catch (error) {
      console.warn('An event could not be sent:', error);
      const refusal = refusalIn(error);
      if (refusal !== null || i === TRIES) throw new NotPublished(refusal);
      await wait(PAUSE_MS);
    }
  }
}

/** A relay refuses with a word and a colon before its reason, such as `rate-limited: too many events`. */
function refusalIn(error: unknown): string | null {
  const reasons = error instanceof AggregateError ? error.errors : [error];
  for (const reason of reasons) {
    const match = /^(?:invalid|blocked|rate-limited|restricted|pow|error): (.+)/.exec(reason instanceof Error ? reason.message : String(reason));
    if (match) return match[1]!;
  }
  return null;
}
