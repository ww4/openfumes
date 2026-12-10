import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchPublicJson, isPublicAddress } from './publicHttp.js';

test.each([
  ['93.184.216.34', true],
  ['2606:2800:220:1:248:1893:25c8:1946', true],
  ['127.0.0.1', false],
  ['10.1.2.3', false],
  ['172.20.0.1', false],
  ['192.168.1.1', false],
  ['169.254.169.254', false],
  ['100.64.0.1', false], // Tailscale
  ['0.0.0.0', false],
  ['::1', false],
  ['fd7a:115c:a1e0::1', false],
  ['fe80::1', false],
  ['::ffff:127.0.0.1', false],
])('%s is public: %s', (address, expected) => expect(isPublicAddress(address)).toBe(expected));

test.each([
  'http://example.com/',
  'https://127.0.0.1/',
  'https://[::1]/',
  'https://localhost/',
  'https://example.com:8443/',
  'https://user:pw@example.com/',
])('refuses %s', async (url) => {
  await expect(fetchPublicJson(url)).rejects.toThrow(/not allowed|not public/);
});

test('refuses a name that points at a private address, without connecting', async () => {
  let connections = 0;
  const server = createServer().on('connection', () => connections++);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await expect(
    fetchPublicJson('https://rebind.example/', { resolve: async () => [{ address: '127.0.0.1', family: 4 }], port }),
  ).rejects.toThrow('not public');
  expect(connections).toBe(0);
  server.close();
});
