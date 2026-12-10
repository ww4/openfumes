import { finalizeEvent, type EventTemplate } from 'nostr-tools/pure';
import { SimplePool } from './nostr.js';

/** Sign events with the scorer's key and send them to every relay. Rejects when no relay takes the event. */
export function makePublisher(relayUrls: string[], secretKey: Uint8Array): (template: EventTemplate) => Promise<void> {
  const pool = new SimplePool({ enablePing: true });
  return async (template) => {
    await Promise.any(pool.publish(relayUrls, finalizeEvent(template, secretKey)));
  };
}
