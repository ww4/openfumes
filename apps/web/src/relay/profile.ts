import { Relay } from 'nostr-tools/relay';
import type { Event, Filter } from 'nostr-tools';
import { config } from '../config.js';

const TIMEOUT_MS = 6000;
const MAX_WRITE_RELAYS = 6;

/** Every relay the app knows, its own first. */
export const allRelays = () => [...new Set([...config.relayUrls, ...config.profileRelayUrls])];

/** The events matching a filter on each relay. A relay that fails is left out. */
export async function ask(urls: string[], filter: Filter): Promise<{ url: string; events: Event[] }[]> {
  const answers = await Promise.all(
    urls.map(async (url) => {
      let relay: Relay | undefined;
      try {
        relay = await withTimeout(Relay.connect(url));
        const events: Event[] = [];
        await withTimeout(
          new Promise<void>((resolve, reject) => {
            relay!.subscribe([filter], {
              onevent: (e) => events.push(e),
              oneose: resolve,
              onclose: (reason) => reject(new Error(reason)),
              eoseTimeout: TIMEOUT_MS * 2, // so silence counts as no answer, not as an empty one
            });
          }),
        );
        return [{ url, events }];
      } catch {
        return [];
      } finally {
        relay?.close();
      }
    }),
  );
  return answers.flat();
}

/** The newest event matching a filter on each relay, with which relays answered. */
async function newest(urls: string[], filter: Filter): Promise<{ url: string; event: Event | null }[]> {
  const answers = await ask(urls, { ...filter, limit: 1 });
  return answers.map(({ url, events }) => ({ url, event: events.sort((a, b) => b.created_at - a.created_at)[0] ?? null }));
}

export interface FoundProfile {
  /** The newest profile, or null if the relays that answered have none */
  event: Event | null;
  /** Relays that have a profile for this person */
  relays: string[];
  /** How many of the public relays answered */
  publicAnswers: number;
}

/** Look for a person's profile (kind 0) on the app's relay and the public ones. */
export async function findProfile(pubkey: string): Promise<FoundProfile> {
  const answers = await newest(allRelays(), { kinds: [0], authors: [pubkey] });
  const events = answers.flatMap((a) => a.event ?? []).sort((a, b) => b.created_at - a.created_at);
  return {
    event: events[0] ?? null,
    relays: answers.filter((a) => a.event).map((a) => a.url),
    publicAnswers: answers.filter((a) => config.profileRelayUrls.includes(a.url)).length,
  };
}

/** The relays a person posts to, where their followers read (NIP-65). Empty when they have not listed any. */
export async function findWriteRelays(pubkey: string): Promise<string[]> {
  const answers = await newest(allRelays(), { kinds: [10002], authors: [pubkey] });
  const list = answers.flatMap((a) => a.event ?? []).sort((a, b) => b.created_at - a.created_at)[0];
  const urls = (list?.tags ?? []).flatMap(([name, url, use]) => (name === 'r' && url?.startsWith('wss://') && use !== 'read' ? [url] : []));
  return [...new Set(urls)].slice(0, MAX_WRITE_RELAYS);
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS))]);
}
