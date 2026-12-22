import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WalletSettings } from './WalletSettings.js';

const wallet = vi.hoisted(() => ({ init: vi.fn(), launchModal: vi.fn(), onConnected: vi.fn(() => () => {}), closeModal: vi.fn(), disconnect: vi.fn() }));
vi.mock('@getalby/bitcoin-connect', () => wallet);
const budget = vi.hoisted(() => ({ value: { kind: 'unknown' } as import('./nwc.js').Budget }));
const check = vi.hoisted(() => ({ value: { kind: 'ready' } as import('./nwc.js').WalletCheck }));
vi.mock('./nwc.js', async (original) => ({ ...(await original<typeof import('./nwc.js')>()), readBudget: async () => budget.value, checkWallet: async () => check.value }));

test('asks the wallet for a connection that can only pay, up to the monthly limit the person chose', async () => {
  const user = userEvent.setup();
  render(<WalletSettings connected={false} onChange={() => {}} />);
  const limit = screen.getByLabelText(/at most this many sats a month/);
  await user.clear(limit);
  await user.type(limit, '5,000x');
  await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
  await vi.waitFor(() => expect(wallet.launchModal).toHaveBeenCalled());
  expect(wallet.init.mock.calls[0]![0]).toMatchObject({
    providerConfig: { nwc: { authorizationUrlOptions: { maxAmount: 5000, budgetRenewal: 'monthly', requestMethods: ['pay_invoice', 'get_budget', 'get_info'] } } },
  });
});

test('will not connect without a limit', async () => {
  const user = userEvent.setup();
  render(<WalletSettings connected={false} onChange={() => {}} />);
  await user.clear(screen.getByLabelText(/at most this many sats a month/));
  expect((screen.getByRole('button', { name: 'Connect wallet' }) as HTMLButtonElement).disabled).toBe(true);
});

test.each([
  [{ kind: 'limited', totalSats: 10_000, usedSats: 2500, renewal: 'monthly', renewsAt: null }, /at most 10,000 sats a month\. 2,500 sats are spent/],
  [{ kind: 'unlimited' }, /has no spending limit/],
  [{ kind: 'unknown' }, /did not tell OpenFumes how much/],
] as const)('says what the wallet allows: %j', async (value, text) => {
  budget.value = value;
  render(<WalletSettings connected onChange={() => {}} />);
  expect(await screen.findByText(text)).toBeTruthy();
});

test.each([
  [{ kind: 'ready' }, /Your wallet answered.*Nothing was paid/],
  [{ kind: 'relay_silent', relays: ['relay.example'] }, /can't reach relay\.example/],
  [{ kind: 'wallet_silent', relays: ['relay.example'], lastSeen: 1797517801 }, /last announced itself there on Dec 17, 2026/],
  [{ kind: 'wallet_silent', relays: ['relay.example'], lastSeen: null }, /never announced itself/],
] as const)('the wallet check explains %j', async (value, text) => {
  check.value = value as unknown as typeof check.value;
  render(<WalletSettings connected onChange={() => {}} />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Check my wallet' }));
  expect(await screen.findByText(text)).toBeTruthy();
});
