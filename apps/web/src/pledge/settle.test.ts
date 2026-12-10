import type { ClaimView } from '@openfumes/scorer/views';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { PaymentRefused } from '../wallet/nwc.js';
import { DEFAULT_RULE, forgetPayment, paymentState, settleClaim, shouldAutoPay, type SettleDeps } from './settle.js';

const NOW = 1796850000;
const pledger = generateSecretKey();
const claim: ClaimView = {
  id: 'a'.repeat(64), createdAt: NOW, pledgeId: 'b'.repeat(64), reportId: 'c'.repeat(64), pledger: getPublicKey(pledger),
  reporter: 'd'.repeat(64), stationId: 'osm:node/1', sats: 500, stationName: 'Marathon',
  price: { fuel: 'regular', payment: 'credit', mills: 3219 }, confirmed: true, reporterPoints: 0, status: 'unpaid', paidAt: null,
};

function setup(over: Partial<SettleDeps> = {}) {
  let time = NOW;
  let invoices = 0;
  const requests: Event[] = [];
  const deps: SettleDeps = {
    lightningAddress: async () => 'joe@wallet.example',
    fetchJson: vi.fn(async (url: string) => {
      if (url === 'https://wallet.example/.well-known/lnurlp/joe') {
        return { callback: 'https://wallet.example/pay?user=joe', allowsNostr: true, nostrPubkey: 'e'.repeat(64), minSendable: 1000, maxSendable: 1e9 };
      }
      const query = new URL(url).searchParams;
      requests.push(JSON.parse(query.get('nostr')!));
      return { pr: `invoice-${++invoices}-${query.get('amount')}` };
    }),
    decodeInvoice: (bolt11) => ({ satoshi: Number(bolt11.split('-')[2]) / 1000, expiresAt: time + 600 }),
    sign: async (t: EventTemplate) => finalizeEvent(t, pledger),
    payInvoice: vi.fn(async () => ({ preimage: 'p' })),
    relays: ['wss://relay.example'],
    now: () => time,
    ...over,
  };
  return { deps, requests, pay: deps.payInvoice as ReturnType<typeof vi.fn>, settle: () => settleClaim(claim, deps), setTime: (t: number) => { time = t; } };
}

describe('the rule for paying without asking', () => {
  test.each([
    [DEFAULT_RULE, true, 0, true],
    [DEFAULT_RULE, false, 100, true],
    [DEFAULT_RULE, false, 99, false],
    [{ whenConfirmed: false, minPoints: null }, true, 9999, false],
    [{ whenConfirmed: false, minPoints: 10 }, true, 5, false],
  ])('%j with confirmed %s and %i points: %s', (rule, confirmed, reporterPoints, expected) => {
    expect(shouldAutoPay(rule, { confirmed, reporterPoints })).toBe(expected);
  });
});

test('pays the exact amount, with a zap request that names the claim and the reporter', async () => {
  const s = setup();
  expect(await s.settle()).toBe('paid');
  expect(s.pay).toHaveBeenCalledExactlyOnceWith('invoice-1-500000');
  const [request] = s.requests;
  expect(request!.kind).toBe(9734);
  expect(request!.tags).toEqual(expect.arrayContaining([
    ['relays', 'wss://relay.example'], ['amount', '500000'], ['p', claim.reporter], ['e', claim.id], ['k', '1576'],
  ]));
});

test('a paid claim is never paid again, even while the server still calls it unpaid', async () => {
  const s = setup();
  await s.settle();
  s.setTime(NOW + 13 * 86_400);
  expect(await s.settle()).toBe('paid');
  expect(s.pay).toHaveBeenCalledOnce();
});

test('two calls at once pay once', async () => {
  const s = setup();
  expect((await Promise.all([s.settle(), s.settle()])).sort()).toEqual(['paid', 'paid']);
  expect(s.pay).toHaveBeenCalledOnce();
});

test('an invoice for another amount is not paid', async () => {
  const s = setup({ decodeInvoice: () => ({ satoshi: 501, expiresAt: NOW + 600 }) });
  expect(await s.settle()).toBe('invoice_mismatch');
  expect(s.pay).not.toHaveBeenCalled();
});

test.each<[string, Partial<SettleDeps>]>([
  ['no Lightning address', { lightningAddress: async () => null }],
  ['an address that cannot take zaps', { fetchJson: async () => ({ callback: 'https://x.example', allowsNostr: false }) }],
  ['an address with an insecure callback', { fetchJson: async () => ({ callback: 'http://x.example', allowsNostr: true, nostrPubkey: 'e'.repeat(64) }) }],
])('%s: nothing is paid', async (_name, over) => {
  const s = setup(over);
  expect(await s.settle()).toBe('no_address');
  expect(s.pay).not.toHaveBeenCalled();
});

test('when the reporter’s wallet service is down, nothing is recorded and it can be tried again', async () => {
  const s = setup({ fetchJson: async () => { throw new TypeError('Failed to fetch'); } });
  expect(await s.settle()).toBe('address_unreachable');
  expect(await paymentState(claim.id)).toBeNull();
});

test('a wallet that refuses can be tried again, with the same invoice', async () => {
  const s = setup();
  s.pay.mockRejectedValueOnce(new PaymentRefused('Not enough sats'));
  expect(await s.settle()).toBe('pay_failed');
  expect(await s.settle()).toBe('paid');
  expect(s.pay.mock.calls).toEqual([['invoice-1-500000'], ['invoice-1-500000']]);
});

describe('when the wallet does not answer', () => {
  const timeout = () => Promise.reject(new Error('timeout'));

  test('it waits 10 minutes, then tries the same invoice, which cannot be paid twice', async () => {
    const s = setup({ decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) });
    s.pay.mockImplementationOnce(timeout);
    expect(await s.settle()).toBe('already_in_progress');
    s.setTime(NOW + 599);
    expect(await s.settle()).toBe('already_in_progress');
    expect(s.pay).toHaveBeenCalledOnce();
    s.setTime(NOW + 600);
    expect(await s.settle()).toBe('paid');
    expect(s.pay.mock.calls).toEqual([['invoice-1-500000'], ['invoice-1-500000']]);
  });

  test('once that invoice has expired, only the person can say whether it was paid', async () => {
    const s = setup();
    s.pay.mockImplementationOnce(timeout);
    await s.settle();
    s.setTime(NOW + 3600);
    expect(await s.settle()).toBe('check_wallet');
    expect(s.pay).toHaveBeenCalledOnce();
    await forgetPayment(claim.id); // "It was not paid"
    expect(await s.settle()).toBe('paid');
    expect(s.pay).toHaveBeenCalledTimes(2);
  });
});

test('if the payment cannot be recorded first, it is not made', async () => {
  const s = setup();
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  await expect(s.settle()).rejects.toThrow();
  expect(s.pay).not.toHaveBeenCalled();
});
