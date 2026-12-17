import type { ClaimView } from '@openfumes/scorer/views';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { PaymentRefused } from '../wallet/nwc.js';
import { forgetPayment, paymentState, settleClaim, type SettleDeps } from './settle.js';

const NOW = 1796850000;
const pledger = generateSecretKey();
const claim: ClaimView = {
  id: 'a'.repeat(64), createdAt: NOW, pledgeId: 'b'.repeat(64), reportId: 'c'.repeat(64), pledger: getPublicKey(pledger),
  reporter: 'd'.repeat(64), stationId: 'osm:node/1', sats: 500, stationName: 'Marathon',
  price: { fuel: 'regular', payment: 'credit', mills: 3219 }, confirmed: true, confirmedByEstablished: false, reporterPoints: 0, reporterEstablished: false, status: 'unpaid', paidAt: null,
};

/** Requests on the relay, which all devices see */
let onRelay: Event[] = [];
beforeEach(() => { onRelay = []; });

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
    findRequests: async () => [...onRelay],
    announce: async (request) => void onRelay.push(request),
    payInvoice: vi.fn(async () => ({ preimage: 'p' })),
    relays: ['wss://relay.example'],
    now: () => time,
    ...over,
  };
  return { deps, requests, pay: deps.payInvoice as ReturnType<typeof vi.fn>, settle: () => settleClaim(claim, deps), setTime: (t: number) => { time = t; } };
}

test('pays the exact amount, with a zap request that names the claim and the reporter', async () => {
  const s = setup();
  expect(await s.settle()).toBe('paid');
  expect(s.pay).toHaveBeenCalledExactlyOnceWith('invoice-1-500000');
  const [request] = s.requests;
  expect(request!.kind).toBe(9734);
  expect(request!.tags).toEqual(expect.arrayContaining([
    ['relays', 'wss://relay.example'], ['amount', '500000'], ['p', claim.reporter], ['e', claim.id], ['k', '3663'], ['q', claim.pledgeId],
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
  expect(await paymentState(claim)).toBeNull();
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
    await forgetPayment(claim); // "It was not paid"
    expect(await s.settle()).toBe('paid');
    expect(s.pay).toHaveBeenCalledTimes(2);
  });
});

describe('with a second device of the same person', () => {
  const request = (n: number) => finalizeEvent({ kind: 9734, created_at: n, content: '', tags: [['q', claim.pledgeId]] }, pledger);

  test('a pledge that the other device began to pay is left to the person', async () => {
    onRelay = [request(1)];
    const s = setup();
    expect(await s.settle()).toBe('other_device');
    expect(await paymentState(claim)).toBe('elsewhere'); // so it is not paid without asking later either
    expect(await s.settle()).toBe('other_device');
    expect(s.requests).toEqual([]);
    expect(s.pay).not.toHaveBeenCalled();
    await forgetPayment(claim); // "It was not paid"
    expect(await s.settle()).toBe('paid');
    expect(s.pay).toHaveBeenCalledOnce();
  });

  test('when both begin at the same moment, this one sees the other before it asks the wallet', async () => {
    const s = setup({ announce: async (own) => void onRelay.push(own, request(2)) });
    expect(await s.settle()).toBe('other_device');
    expect(s.pay).not.toHaveBeenCalled();
  });

  test('after a refusal, it does not try again once the other device has begun', async () => {
    const s = setup();
    s.pay.mockRejectedValueOnce(new PaymentRefused('Not enough sats'));
    expect(await s.settle()).toBe('pay_failed');
    onRelay.push(request(3));
    expect(await s.settle()).toBe('other_device');
    expect(s.pay).toHaveBeenCalledOnce();
  });

  test.each<[string, Partial<SettleDeps>]>([
    ['cannot be asked', { findRequests: async () => { throw new Error('offline'); } }],
    ['does not take the request', { announce: async () => { throw new Error('offline'); } }],
  ])('nothing is paid while the relay %s, and it can be tried again', async (_name, over) => {
    const s = setup(over);
    expect(await s.settle()).toBe('server_unreachable');
    expect(s.pay).not.toHaveBeenCalled();
    expect(await paymentState(claim)).toBeNull();
    const online = setup();
    expect(await online.settle()).toBe('paid');
    expect(online.pay).toHaveBeenCalledOnce();
  });
});

test('a pledge that was paid is not paid again under another claim', async () => {
  const s = setup();
  await s.settle();
  expect(await settleClaim({ ...claim, id: '9'.repeat(64), reporter: '8'.repeat(64) }, s.deps)).toBe('paid');
  expect(s.pay).toHaveBeenCalledOnce();
});

test('if the payment cannot be recorded first, it is not made', async () => {
  const s = setup();
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  await expect(s.settle()).rejects.toThrow();
  expect(s.pay).not.toHaveBeenCalled();
});

describe('a wallet that takes no small payments', () => {
  const strict = (minSats: number) => setup({
    fetchJson: vi.fn(async (url: string) => {
      if (url.includes('/.well-known/')) return { callback: 'https://wallet.example/pay', allowsNostr: true, nostrPubkey: 'e'.repeat(64), minSendable: minSats * 1000 };
      return { pr: `invoice-1-${new URL(url).searchParams.get('amount')}` };
    }),
  });

  test('gets a reward from a watch list rounded up, within the most the list pays', async () => {
    const s = strict(100);
    expect(await settleClaim({ ...claim, pledgeId: '1'.repeat(64), sats: 21, list: `33669:${'f'.repeat(64)}:x`, listMaxSats: 210 }, s.deps)).toBe('paid');
    expect(s.pay).toHaveBeenCalledExactlyOnceWith('invoice-1-100000');
  });

  test('is not paid a pledge, or a reward it would take past the most', async () => {
    const s = strict(100);
    expect(await settleClaim({ ...claim, pledgeId: '2'.repeat(64), sats: 21 }, s.deps)).toBe('below_minimum');
    expect(await settleClaim({ ...claim, pledgeId: '3'.repeat(64), sats: 21, list: `33669:${'f'.repeat(64)}:x`, listMaxSats: 50 }, s.deps)).toBe('below_minimum');
    expect(s.pay).not.toHaveBeenCalled();
  });
});
