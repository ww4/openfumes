import { setTimeout as sleep } from 'node:timers/promises';
import { KIND_BOUNTY_LIST, KIND_CHARGE_REPORT, KIND_DELETION, KIND_FACILITIES, KIND_MOVE, KIND_PLEDGE, KIND_REPORT, KIND_STATION_NAME, KIND_ZAP_RECEIPT } from '@openfumes/protocol';
import type { Event, Filter } from 'nostr-tools';
import { Relay } from './nostr.js';

const PAGE_SIZE = 500;
const EOSE_TIMEOUT_MS = 60_000;
/** Events are asked for from this long before the newest one seen, in case some arrived out of order */
const OVERLAP_S = 600;
/** Receipts carry the time of payment, and a wallet service may publish one much later */
const RECEIPT_OVERLAP_S = 86_400;

const filters = (since: number): Filter[] => [
  { kinds: [KIND_REPORT, KIND_STATION_NAME, KIND_FACILITIES, KIND_CHARGE_REPORT, KIND_PLEDGE, KIND_BOUNTY_LIST, KIND_MOVE, KIND_DELETION], since },
  { kinds: [KIND_ZAP_RECEIPT], since: Math.max(0, since - RECEIPT_OVERLAP_S) },
];

export interface EventHandlers {
  /** Events already on the relay when the connection was made, in no particular order. May repeat known ones. */
  onBacklog: (events: Event[]) => Promise<void>;
  /** An event that arrived while connected */
  onEvent: (event: Event) => void;
}

/** Follow reports, names, pledges, deletions and zap receipts created at or after `since` on every relay, reconnecting until the returned function is called. */
export function subscribe(
  relayUrls: string[],
  since: number,
  handlers: EventHandlers,
  { retryMs = 5000 } = {},
): () => void {
  const stop = new AbortController();
  for (const url of relayUrls) void follow(url, since, handlers, retryMs, stop.signal);
  return () => stop.abort();
}

async function follow(url: string, since: number, handlers: EventHandlers, retryMs: number, signal: AbortSignal) {
  let from = since;
  const seen = (event: Event) => {
    // Capped at the present, so an event dated in the future cannot make a reconnect skip real reports.
    from = Math.max(from, Math.min(event.created_at, Math.floor(Date.now() / 1000)) - OVERLAP_S);
  };
  while (!signal.aborted) {
    try {
      await session(url, from, handlers, seen, signal);
    } catch (error) {
      console.error(`Relay ${url}:`, error);
    }
    await sleep(retryMs, undefined, { signal }).catch(() => {});
  }
}

/** One connection: subscribe, fetch what is already there, then pass on live events until the connection closes. */
async function session(
  url: string,
  since: number,
  handlers: EventHandlers,
  seen: (event: Event) => void,
  signal: AbortSignal,
): Promise<void> {
  const relay = await Relay.connect(url, { enablePing: true });
  try {
    const closed = new Promise<void>((resolve) => {
      relay.onclose = () => resolve();
      signal.addEventListener('abort', () => resolve(), { once: true });
    });

    // Subscribed before fetching the backlog, so nothing falls between the two.
    const backlog = new Map<string, Event>();
    let live = false;
    // The filter also applies to live events, so it must reach back as far as a reporter's clock may be wrong.
    relay.subscribe(filters(Math.floor(Date.now() / 1000) - OVERLAP_S), {
      onevent: (event) => {
        if (!live) {
          backlog.set(event.id, event);
          return;
        }
        seen(event);
        handlers.onEvent(event);
      },
    });

    for (const filter of filters(since)) {
      for (const event of await fetchAll(relay, filter)) backlog.set(event.id, event);
    }
    live = true;
    await handlers.onBacklog([...backlog.values()]);
    backlog.forEach(seen);
    await closed;
  } finally {
    relay.close();
  }
  if (!signal.aborted) throw new Error('connection closed');
}

/** Relays return the newest events first and cap each answer, so page backwards until nothing new comes. */
export async function fetchAll(relay: Relay, filter: Filter): Promise<Iterable<Event>> {
  const found = new Map<string, Event>();
  let until: number | undefined;
  for (;;) {
    const page = await fetchPage(relay, { ...filter, until, limit: PAGE_SIZE });
    const before = found.size;
    for (const event of page) {
      found.set(event.id, event);
      until = Math.min(until ?? Infinity, event.created_at);
    }
    if (found.size === before) return found.values();
  }
}

function fetchPage(relay: Relay, filter: Filter): Promise<Event[]> {
  return new Promise((resolve, reject) => {
    const events: Event[] = [];
    const sub = relay.subscribe([filter], {
      eoseTimeout: EOSE_TIMEOUT_MS,
      onevent: (event) => events.push(event),
      oneose: () => {
        resolve(events);
        sub.close();
      },
      onclose: (reason) => reject(new Error(`relay ended the query: ${reason}`)), // no effect after oneose
    });
  });
}
