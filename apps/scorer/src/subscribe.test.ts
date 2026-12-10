import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Event, Filter } from 'nostr-tools';
import { matchFilter, matchFilters } from 'nostr-tools';
import { WebSocketServer, type WebSocket } from 'ws';
import { subscribe } from './subscribe.js';
import { keys, reportEvent } from './testing.js';

/** Enough of a relay to test against: newest first and at most `limit` stored events, as strfry does. */
class FakeRelay {
  stored: Event[] = [];
  #subs = new Map<WebSocket, Map<string, Filter[]>>();
  #server: WebSocketServer;

  static async start(port = 0): Promise<FakeRelay> {
    const relay = new FakeRelay(port);
    await once(relay.#server, 'listening');
    return relay;
  }
  private constructor(port: number, private maxLimit = 3) {
    this.#server = new WebSocketServer({ port, host: '127.0.0.1' });
    this.#server.on('connection', (ws) => {
      const subs = new Map<string, Filter[]>();
      this.#subs.set(ws, subs);
      ws.on('close', () => this.#subs.delete(ws));
      ws.on('message', (data) => {
        const [type, id, ...filters] = JSON.parse(String(data)) as [string, string, ...Filter[]];
        if (type === 'CLOSE') subs.delete(id);
        if (type !== 'REQ') return;
        subs.set(id, filters);
        for (const filter of filters) {
          this.stored
            .filter((e) => matchFilter(filter, e))
            .sort((a, b) => b.created_at - a.created_at)
            .slice(0, Math.min(filter.limit ?? Infinity, this.maxLimit))
            .forEach((e) => ws.send(JSON.stringify(['EVENT', id, e])));
        }
        ws.send(JSON.stringify(['EOSE', id]));
      });
    });
  }
  get port() { return (this.#server.address() as AddressInfo).port; }
  get url() { return `ws://127.0.0.1:${this.port}`; }
  add(event: Event) {
    this.stored.push(event);
    for (const [ws, subs] of this.#subs) {
      for (const [id, filters] of subs) if (matchFilters(filters, event)) ws.send(JSON.stringify(['EVENT', id, event]));
    }
  }
  stop(): Promise<void> {
    for (const ws of this.#subs.keys()) ws.terminate();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }
}

const now = Math.floor(Date.now() / 1000);
const at = (secondsAgo: number) => reportEvent(keys.a, { at: now - secondsAgo });

function listen(url: string, since: number) {
  const backlog: number[] = [];
  const live: number[] = [];
  const stop = subscribe([url], since, {
    onBacklog: async (events) => void backlog.push(...events.map((e) => now - e.created_at)),
    onEvent: (e) => void live.push(now - e.created_at),
  }, { retryMs: 20 });
  return { backlog, live, stop };
}

test('fetches a backlog larger than the relay returns at once, then follows live events', async () => {
  const relay = await FakeRelay.start();
  const ages = [9000, 8000, 7000, 6000, 5000, 4000, 3000, 100];
  relay.stored = ages.map(at);
  const got = listen(relay.url, now - 8500);
  await vi.waitFor(() => expect(new Set(got.backlog)).toEqual(new Set(ages.slice(1))));
  relay.add(at(0));
  relay.add(at(590)); // from a phone whose clock is slow
  await vi.waitFor(() => expect(got.live).toEqual([0, 590]));
  got.stop();
  await relay.stop();
});

test('reconnects and picks up what it missed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const first = await FakeRelay.start();
  const { port } = first;
  first.stored = [at(5000)];
  const got = listen(first.url, 0);
  await vi.waitFor(() => expect(got.backlog).toEqual([5000]));
  await first.stop();
  await new Promise((resolve) => setTimeout(resolve, 50)); // at least one failed attempt

  const second = await FakeRelay.start(port);
  second.stored = [at(5000), at(2000)];
  await vi.waitFor(() => expect(got.backlog).toContain(2000));
  second.add(at(0));
  await vi.waitFor(() => expect(got.live).toEqual([0]));
  got.stop();
  await second.stop();
  vi.restoreAllMocks();
});

test('an event dated in the future does not make a reconnect skip real ones', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const first = await FakeRelay.start();
  const { port } = first;
  first.stored = [at(-999_999)];
  const got = listen(first.url, 0);
  await vi.waitFor(() => expect(got.backlog).toEqual([-999_999]));
  await first.stop();
  const second = await FakeRelay.start(port);
  second.stored = [at(5)];
  await vi.waitFor(() => expect(got.backlog).toContain(5));
  got.stop();
  await second.stop();
  vi.restoreAllMocks();
});
