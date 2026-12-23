import type { ClaimView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Identity } from '../identity/identity.js';
import { RewardArrived } from './RewardArrived.js';

const relays = vi.hoisted(() => ({ take: true, publishTo: vi.fn() }));
vi.mock('../outbox/publish.js', () => ({ publishTo: relays.publishTo }));
vi.mock('../relay/profile.js', () => ({ findWriteRelays: async () => ['wss://mine.example'] }));

const now = Math.floor(Date.now() / 1000);
const paid = (id: string, sats = 21, paidAt: number | null = now - 60) =>
  ({ id, sats, paidAt, status: paidAt === null ? 'unpaid' : 'paid', stationName: 'Hess', price: { fuel: 'regular', payment: 'credit', mills: 3139 } }) as ClaimView;
const sign = vi.fn(async (t: object) => ({ ...t, id: 'n' }));
const identity = (fresh = false) => ({ pubkey: 'a'.repeat(64), fresh, sign }) as unknown as Identity;
const show = (won: ClaimView[], fresh = false) => render(<RewardArrived identity={identity(fresh)} won={won} />);
beforeEach(() => {
  localStorage.clear();
  sign.mockClear();
  relays.publishTo.mockReset().mockResolvedValue(true);
});

test('posts what it showed, from their own account, only on a tap, and offers it once', async () => {
  const { unmount } = show([paid('c1')]);
  const shown = document.querySelector('blockquote')!.textContent;
  expect(shown).toContain('I just earned 21 sats for reporting a gas price');
  expect(shown).not.toContain('Hess');
  expect(sign).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Share on Nostr' }));
  expect(await screen.findByText('Posted to your Nostr feed.')).toBeTruthy();
  expect(sign).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 1, content: shown }));
  expect(relays.publishTo.mock.calls[0]![0]).toContain('wss://mine.example');
  unmount();
  expect(show([paid('c1')]).container.textContent).toBe('');
});

test('No thanks posts nothing and is not asked again, but the next reward is', async () => {
  const { unmount } = show([paid('c1')]);
  await userEvent.setup().click(screen.getByRole('button', { name: 'No thanks' }));
  expect(screen.queryByRole('button')).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  unmount();
  show([paid('c1'), paid('c2', 50)]);
  expect(document.body.textContent).toContain('You were paid 50 sats');
});

test('a post that no relay took can be tried again', async () => {
  relays.publishTo.mockResolvedValueOnce(false);
  show([paid('c1')]);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Share on Nostr' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Share on Nostr' }));
  expect(await screen.findByText('Posted to your Nostr feed.')).toBeTruthy();
});

test('nothing for rewards that are unpaid or long paid, and no post from a new account', () => {
  const { container, unmount } = show([paid('c1', 21, null), paid('c2', 21, now - 30 * 86_400)]);
  expect(container.textContent).toBe('');
  unmount();
  show([paid('c1')], true);
  expect(screen.queryByRole('button', { name: 'Share on Nostr' })).toBeNull();
  expect(document.body.textContent).toContain('You were paid 21 sats');
});
