import { checkWallet, clearConnection, hasConnection, payInvoice, PaymentRefused, readBudget, saveConnection, walletAnswers } from './nwc.js';

const answer = vi.hoisted(() => ({ value: undefined as unknown, closed: 0, info: [] as unknown[], pay: async (): Promise<unknown> => ({ preimage: 'p' }) }));
const relay = vi.hoisted(() => ({ answers: [] as { url: string; events: { created_at: number }[] }[] }));
vi.mock('../relay/profile.js', () => ({ ask: async () => relay.answers }));
vi.mock('@getalby/sdk/nwc', async (original) => {
  const real = await original<typeof import('@getalby/sdk/nwc')>();
  class NWCClient extends real.NWCClient {
    override async getBudget() {
      if (answer.value instanceof Error) throw answer.value;
      return answer.value as never;
    }
    override async getInfo() {
      const next = answer.info.shift();
      if (next instanceof Error) throw next;
      return next as never;
    }
    override async payInvoice() { return answer.pay() as never; }
    override close() { answer.closed++; }
  }
  return { ...real, NWCClient };
});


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

test('knows a wallet that is there, even if it says no or needs a moment to wake, from one that is silent', async () => {
  const { Nip47ReplyTimeoutError, Nip47WalletError } = await import('@getalby/sdk/nwc');
  const silence = () => new Nip47ReplyTimeoutError('reply timeout', 'INTERNAL');
  await saveConnection(uri);
  for (const [info, expected] of [
    [[{ methods: ['pay_invoice'] }], true],
    [[new Nip47WalletError('no', 'RESTRICTED')], true],
    [[silence(), { methods: ['pay_invoice'] }], true],
    [[silence(), silence()], false],
  ] as const) {
    answer.info = [...info];
    expect(await walletAnswers()).toBe(expected);
  }
});

test.each([
  ['INSUFFICIENT_BALANCE', true],
  ['QUOTA_EXCEEDED', true],
  ['PAYMENT_FAILED', false],
  ['INTERNAL', false],
  ['SOMETHING_NEW', false],
])('an error %s proves that nothing was paid: %s', async (code, certain) => {
  const { Nip47WalletError } = await import('@getalby/sdk/nwc');
  await saveConnection(uri);
  answer.pay = async () => { throw new Nip47WalletError('no', code); };
  await expect(payInvoice('lnbc1')).rejects.toMatchObject({ constructor: PaymentRefused, certain });
});

test('a wallet library that never finishes counts as no answer, not as a refusal', async () => {
  await saveConnection(uri);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    let begun = () => {};
    const started = new Promise<void>((resolve) => { begun = resolve; });
    answer.pay = () => { begun(); return new Promise(() => {}); };
    const result = payInvoice('lnbc1').catch((error: unknown) => error);
    await started;
    await vi.advanceTimersByTimeAsync(100_000);
    const error = await result;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PaymentRefused);
  } finally {
    vi.useRealTimers();
  }
});

test('the check says which part of the way to the wallet does not work', async () => {
  const { Nip47ReplyTimeoutError } = await import('@getalby/sdk/nwc');
  const silence = new Nip47ReplyTimeoutError('reply timeout', 'INTERNAL');
  const url = 'wss://relay.example';
  await saveConnection(uri);
  for (const [answers, info, expected] of [
    [[], undefined, { kind: 'relay_silent', relays: ['relay.example'] }],
    [[{ url, events: [] }], silence, { kind: 'wallet_silent', relays: ['relay.example'], lastSeen: null }],
    [[{ url, events: [{ created_at: 5 }] }], silence, { kind: 'wallet_silent', relays: ['relay.example'], lastSeen: 5 }],
    [[{ url, events: [] }], { methods: ['get_info'] }, { kind: 'cannot_pay' }],
    [[{ url, events: [] }], { methods: ['pay_invoice'] }, { kind: 'ready' }],
  ] as const) {
    relay.answers = answers as unknown as typeof relay.answers;
    answer.info = [info, info];
    expect(await checkWallet()).toEqual(expected);
  }
});

describe('the spending limit', () => {
  test.each([
    [{ total_budget: 10_000_000, used_budget: 2_500_999, renewal_period: 'monthly', renews_at: 1797454800 }, { kind: 'limited', totalSats: 10_000, usedSats: 2500, renewal: 'monthly', renewsAt: 1797454800 }],
    [{}, { kind: 'unlimited' }],
    [new Error('NOT_IMPLEMENTED'), { kind: 'unknown' }],
  ])('reads %j from the wallet', async (value, expected) => {
    await saveConnection(uri);
    answer.value = value;
    const closed = answer.closed;
    expect(await readBudget()).toEqual(expected);
    expect(answer.closed).toBe(closed + 1);
  });

  test('without a wallet there is nothing to ask', async () => {
    expect(await readBudget()).toEqual({ kind: 'unknown' });
  });
});
