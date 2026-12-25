import { set } from 'idb-keyval';
import type { ClaimView } from '@openfumes/scorer/views';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { PaymentRefused } from '../wallet/nwc.js';
import { forgetPayment, invoicedSats, openPayment, paymentState, settleClaim, type SettleDeps } from './settle.js';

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
    walletAnswers: async () => true,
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
    await forgetPayment(claim, NOW + 3600); // "It was not paid"
    expect(await s.settle()).toBe('paid');
    expect(s.pay).toHaveBeenCalledTimes(2);
  });

  test('a refusal of the second try does not prove that the first one failed', async () => {
    const s = setup({ decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) });
    s.pay.mockImplementationOnce(timeout).mockRejectedValue(new PaymentRefused('invoice already paid'));
    await s.settle();
    s.setTime(NOW + 600);
    expect(await s.settle()).toBe('check_wallet');
    s.setTime(NOW + 7200); // the invoice has expired, and a new one could be paid as well
    expect(await s.settle()).toBe('check_wallet');
    expect(s.requests).toHaveLength(1);
    expect(s.pay).toHaveBeenCalledTimes(2);
  });

  test('"It was not paid" keeps to the same invoice while that can still be paid, and to its doubt', async () => {
    const s = setup({ decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) });
    s.pay.mockImplementationOnce(timeout).mockRejectedValue(new PaymentRefused('no'));
    await s.settle();
    s.setTime(NOW + 600);
    await s.settle();
    await forgetPayment(claim, NOW + 700);
    expect(await s.settle()).toBe('check_wallet');
    expect(new Set(s.pay.mock.calls.flat())).toEqual(new Set(['invoice-1-500000']));
  });

  test('says when it can be tried again, also after a reload', async () => {
    const s = setup({ decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) });
    expect(await openPayment(claim, NOW)).toBeNull();
    s.pay.mockImplementationOnce(timeout);
    await s.settle();
    expect(await openPayment(claim, NOW + 1)).toEqual({ outcome: 'already_in_progress', retryAt: NOW + 600 });
    expect(await openPayment(claim, NOW + 3600)).toEqual({ outcome: 'check_wallet' });
  });

  test('a wallet that sleeps is not asked to pay, and nothing is left in doubt', async () => {
    let awake = false;
    const s = setup({ walletAnswers: async () => awake });
    expect(await s.settle()).toBe('wallet_silent');
    expect(await paymentState(claim)).toBeNull();
    expect([s.pay.mock.calls.length, s.requests.length, onRelay.length]).toEqual([0, 0, 0]);
    awake = true;
    expect(await s.settle()).toBe('paid');
  });

  test('a wallet that sleeps after an unanswered payment does not make that one unpaid', async () => {
    let awake = true;
    const s = setup({ walletAnswers: async () => awake, decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) });
    s.pay.mockImplementationOnce(timeout);
    await s.settle();
    awake = false;
    s.setTime(NOW + 600);
    expect(await s.settle()).toBe('already_in_progress');
    expect(await paymentState(claim)).toBe('sent');
    awake = true;
    expect(await s.settle()).toBe('paid'); // without another wait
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
    await forgetPayment(claim, NOW); // "It was not paid"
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

  test('is rounded up no further than the caller allows, whatever the server says the list pays', async () => {
    const s = strict(100);
    const reward = { ...claim, sats: 21, list: `33669:${'f'.repeat(64)}:x`, listMaxSats: 5000 };
    expect(await settleClaim({ ...reward, pledgeId: '4'.repeat(64) }, s.deps, 60)).toBe('below_minimum');
    expect(s.pay).not.toHaveBeenCalled();
    expect(await settleClaim({ ...reward, pledgeId: '5'.repeat(64) }, s.deps, 100)).toBe('paid');
    expect(await invoicedSats({ ...reward, pledgeId: '5'.repeat(64) })).toBe(100);
  });

  test('is not paid a pledge, or a reward it would take past the most', async () => {
    const s = strict(100);
    expect(await settleClaim({ ...claim, pledgeId: '2'.repeat(64), sats: 21 }, s.deps)).toBe('below_minimum');
    expect(await settleClaim({ ...claim, pledgeId: '3'.repeat(64), sats: 21, list: `33669:${'f'.repeat(64)}:x`, listMaxSats: 50 }, s.deps)).toBe('below_minimum');
    expect(s.pay).not.toHaveBeenCalled();
  });
});

describe('paths that could pay twice', () => {
  const timeout = () => Promise.reject(new Error('timeout'));
  const hour = { decodeInvoice: () => ({ satoshi: 500, expiresAt: NOW + 3600 }) };
  const invoices = (s: ReturnType<typeof setup>) => new Set(s.pay.mock.calls.flat()).size;
  test('A late wake: said not paid while the invoice lives, new invoice after it', async () => {
    const s = setup(hour);
    s.pay.mockImplementationOnce(timeout).mockRejectedValueOnce(new PaymentRefused('no route'));
    await s.settle(); s.setTime(NOW + 600);
    expect(await s.settle()).toBe('check_wallet');
    await forgetPayment(claim, NOW + 700); // true at this moment; the sleeping wallet pays invoice 1 at NOW+1000
    s.setTime(NOW + 3700);
    const out = await s.settle();
    expect([out, invoices(s)]).toEqual(['check_wallet', 1]);
  });
  test('B first answer is an error although the payment is still under way', async () => {
    const s = setup(hour);
    s.pay.mockRejectedValueOnce(new PaymentRefused('PAYMENT_FAILED: timeout', false));
    await s.settle(); s.setTime(NOW + 3700);
    const out = await s.settle();
    expect([out, invoices(s)]).toEqual(['check_wallet', 1]);
  });
  test('C record "refused" written by the version that is live now', async () => {
    const s = setup(hour);
    await set(`pledge payment ${claim.pledgeId}`, { state: 'refused', bolt11: 'old', expiresAt: NOW - 1, at: NOW - 4000, known: [] });
    const out = await s.settle();
    expect([out, invoices(s)]).toEqual(['check_wallet', 0]);
  });
  test('D other device seen after own unanswered try, then "not paid"', async () => {
    const s = setup(hour);
    s.pay.mockImplementationOnce(timeout);
    await s.settle(); s.setTime(NOW + 600);
    onRelay.push(finalizeEvent({ kind: 9734, created_at: 5, content: '', tags: [['q', claim.pledgeId]] }, pledger));
    expect(await s.settle()).toBe('other_device');
    await forgetPayment(claim, NOW + 700);
    await s.settle();
    expect(invoices(s)).toBe(1); // invoice 1 can still be paid
  });
});
