import { clearConnection, hasConnection, payInvoice, PaymentRefused, saveConnection } from './nwc.js';

const uri = `nostr+walletconnect://${'a'.repeat(64)}?relay=wss%3A%2F%2Frelay.example&secret=${'b'.repeat(64)}`;

test('keeps a valid connection across reloads', async () => {
  await saveConnection(` ${uri}\n`);
  expect(await hasConnection()).toBe(true);
  vi.resetModules();
  expect(await (await import('./nwc.js')).hasConnection()).toBe(true);
  await clearConnection();
  expect(await hasConnection()).toBe(false);
});

test.each(['https://example.com', '', 'nostr+walletconnect://abc', uri.replace(/&secret=.*/, '')])('refuses %j', async (bad) => {
  await expect(saveConnection(bad)).rejects.toThrow();
  expect(await hasConnection()).toBe(false);
});

test('the connection is never put in a web request', async () => {
  const fetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  await saveConnection(uri);
  expect(JSON.stringify(fetch.mock.calls)).not.toContain('b'.repeat(64));
  expect(fetch).not.toHaveBeenCalled();
});

test('paying without a wallet is a refusal, so nothing can be in flight', async () => {
  await expect(payInvoice('lnbc1')).rejects.toThrow(PaymentRefused);
});
