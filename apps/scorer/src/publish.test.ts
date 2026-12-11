import { getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { makePublisher } from './publish.js';
import { keys, NOW } from './testing.js';

const template = { kind: 3661, created_at: NOW, content: '', tags: [] };

test('signs and sends, and succeeds when one relay of two is down', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const received: Event[] = [];
  server.on('connection', (ws) =>
    ws.on('message', (data) => {
      const [type, event] = JSON.parse(String(data)) as [string, Event];
      if (type !== 'EVENT') return;
      received.push(event);
      ws.send(JSON.stringify(['OK', event.id, true, '']));
    }),
  );
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await makePublisher(['ws://127.0.0.1:1', url], keys.a)(template);
  expect(received).toHaveLength(1);
  expect(verifyEvent(received[0]!)).toBe(true);
  expect(received[0]!.pubkey).toBe(getPublicKey(keys.a));
  for (const ws of server.clients) ws.terminate();
  server.close();
});

test('rejects when no relay can be reached', async () => {
  await expect(makePublisher(['ws://127.0.0.1:1'], keys.a)(template)).rejects.toThrow();
});
