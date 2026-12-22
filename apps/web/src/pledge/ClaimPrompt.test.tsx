import type { ClaimView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClaimPrompt } from './ClaimPrompt.js';
import type { SettleOutcome } from './settle.js';

const claim: ClaimView = {
  id: 'a'.repeat(64), createdAt: 1, pledgeId: 'b'.repeat(64), reportId: 'c'.repeat(64), pledger: 'd'.repeat(64), reporter: 'e'.repeat(64),
  stationId: 'osm:node/1', sats: 500, stationName: 'Marathon', price: { fuel: 'diesel', payment: 'credit', mills: 3219 },
  confirmed: false, confirmedByEstablished: false, reporterPoints: 10, reporterEstablished: false, status: 'unpaid', paidAt: null,
};
beforeEach(() => vi.stubGlobal('fetch', async () => Response.json({ name: null })));
function setup(outcome: SettleOutcome | null = null, walletConnected = true) {
  const on = { onPay: vi.fn(async () => {}), onResolve: vi.fn(async () => {}), onConnect: vi.fn() };
  render(<ClaimPrompt claim={claim} outcome={outcome} walletConnected={walletConnected} wallet="ready" {...on} />);
  return { ...on, user: userEvent.setup() };
}

test('says who, how much, where and for what price', () => {
  setup();
  expect(document.body.textContent).toMatch(/Pay 500 sats to npub1/);
  expect(document.body.textContent).toMatch(/diesel at \$3\.219.* at Marathon/);
  expect(document.body.textContent).toContain('Nobody else has confirmed it yet');
});

test('Pay pays, and Not now pays nothing', async () => {
  const { user, onPay } = setup();
  await user.click(screen.getByRole('button', { name: 'Pay' }));
  expect(onPay).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Not now' }));
  expect(onPay).toHaveBeenCalledOnce();
  expect(screen.queryByText(/Pay 500 sats/)).toBeNull();
});

test('without a wallet, it offers to connect one', async () => {
  const { user, onConnect } = setup(null, false);
  expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Connect a wallet to pay' }));
  expect(onConnect).toHaveBeenCalledOnce();
});

test('when the outcome is unknown it asks, and never offers to simply pay again', async () => {
  const { user, onResolve } = setup('check_wallet');
  expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'It was paid' }));
  expect(onResolve).toHaveBeenCalledExactlyOnceWith(true);
});

test('a wallet that slept can simply be tried again', async () => {
  const { user, onPay } = setup('wallet_silent');
  expect(document.body.textContent).toContain('nothing was paid');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(onPay).toHaveBeenCalledOnce();
});

test('an unanswered payment says when it can be tried again, and can be marked as paid at once', async () => {
  const props = { claim, walletConnected: true, wallet: 'ready' as const, onPay: vi.fn(async () => {}), onResolve: vi.fn(async () => {}), onConnect: () => {} };
  const soon = Math.floor(Date.now() / 1000) + 300;
  const { rerender } = render(<ClaimPrompt {...props} outcome="already_in_progress" retryAt={soon} />);
  const retry = () => screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement;
  expect(retry().disabled).toBe(true);
  expect(document.body.textContent).toMatch(/You can try again at \d+:\d\d/);
  rerender(<ClaimPrompt {...props} outcome="already_in_progress" retryAt={soon - 600} />);
  expect(retry().disabled).toBe(false);
  await userEvent.setup().click(screen.getByRole('button', { name: 'It was paid' }));
  expect(props.onResolve).toHaveBeenCalledExactlyOnceWith(true);
  expect(props.onPay).not.toHaveBeenCalled();
});

test('a claim won by an answer says what the driver settled, not a price', () => {
  const { price: _, ...rest } = claim;
  render(<ClaimPrompt claim={{ ...rest, settled: { facility: 'trucks', has: true }, confirmed: true }} outcome={null} walletConnected wallet="ready" onPay={async () => {}} onResolve={async () => {}} onConnect={() => {}} />);
  expect(document.body.textContent).toMatch(/second driver to say that semi trucks can fill up at Marathon, which\s+settled it/);
  expect(document.body.textContent).not.toMatch(/\$/);
});
