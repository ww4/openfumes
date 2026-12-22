import type { ClaimView } from '@openfumes/scorer/views';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WalletCheck } from '../wallet/nwc.js';
import { Claims } from './Claims.js';

const claim: ClaimView = {
  id: 'a'.repeat(64), createdAt: 1, pledgeId: 'b'.repeat(64), reportId: 'c'.repeat(64), pledger: 'd'.repeat(64), reporter: 'e'.repeat(64),
  stationId: 'osm:node/1', sats: 21, stationName: 'Hess', price: { fuel: 'regular', payment: 'credit', mills: 3139 },
  confirmed: false, confirmedByEstablished: false, reporterPoints: 10, reporterEstablished: false, status: 'unpaid', paidAt: null,
};
const check = vi.hoisted(() => ({ run: vi.fn<() => Promise<unknown>>() }));
vi.mock('../wallet/nwc.js', async (original) => ({ ...(await original<typeof import('../wallet/nwc.js')>()), checkWallet: check.run }));
const asleep: WalletCheck = { kind: 'wallet_silent', relays: ['relay.primal.net'], lastSeen: null };
beforeEach(() => {
  check.run.mockReset();
  vi.stubGlobal('fetch', async () => Response.json({ name: null }));
});

const show = (walletConnected = true) => {
  const onPay = vi.fn(async () => {});
  render(<Claims owed={[{ claim, outcome: null }]} walletConnected={walletConnected} onPay={onPay} onResolve={async () => {}} onConnect={() => {}} />);
  return onPay;
};
const pay = (name = 'Pay') => screen.getByRole('button', { name }) as HTMLButtonElement;

test('Pay waits for the wallet to answer', async () => {
  let answer = (_: WalletCheck) => {};
  check.run.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const onPay = show();
  expect(pay('Checking your wallet…').disabled).toBe(true);
  await act(async () => answer({ kind: 'ready' }));
  await userEvent.setup().click(pay());
  expect(onPay).toHaveBeenCalledExactlyOnceWith(claim);
});

test('a wallet that sleeps holds Pay and says how to start it, until the person is back from it', async () => {
  check.run.mockResolvedValueOnce(asleep).mockResolvedValue({ kind: 'ready' });
  const onPay = show();
  expect(await screen.findByText(/isn't answering, so you can't pay yet/)).toBeTruthy();
  expect(document.body.textContent).toContain('Start wallet service');
  expect(pay().disabled).toBe(true);
  await userEvent.setup().click(pay());
  expect(onPay).not.toHaveBeenCalled();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(pay().disabled).toBe(false);
  expect(screen.queryByText(/isn't answering/)).toBeNull();
});

test('Check again asks the wallet again', async () => {
  check.run.mockResolvedValueOnce({ kind: 'relay_silent', relays: ['relay.example'] }).mockResolvedValue({ kind: 'ready' });
  show();
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Check again' }));
  expect(pay().disabled).toBe(false);
});

test('without a wallet there is nothing to check', () => {
  show(false);
  expect(check.run).not.toHaveBeenCalled();
  expect(pay('Connect a wallet to pay').disabled).toBe(false);
});
