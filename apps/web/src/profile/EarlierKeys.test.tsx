import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { nsecEncode } from 'nostr-tools/nip19';
import { generateSecretKey } from 'nostr-tools/pure';
import { importNsec, loadIdentity } from '../identity/identity.js';
import { EarlierKeys } from './EarlierKeys.js';

const move = vi.hoisted(() => ({ moveAccount: vi.fn(async (_from: { pubkey: string }, _to: { pubkey: string }) => {}) }));
vi.mock('../identity/move.js', () => ({ ...move, holdingsOf: async () => ({ points: 30, accepted: 1, winnings: 1, pledges: 0 }) }));
beforeEach(() => {
  move.moveAccount.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('fetch', async () => Response.json({ name: null }));
});

async function setup() {
  const old = await loadIdentity();
  const now = await importNsec(nsecEncode(generateSecretKey()));
  const onMoved = vi.fn();
  render(<EarlierKeys identity={now} onMoved={onMoved} />);
  await screen.findByText('You have 30 points, 1 unpaid win on an earlier account');
  return { old, now, onMoved, user: userEvent.setup() };
}

test('moves only after a warning that it cannot be undone', async () => {
  const { old, now, onMoved, user } = await setup();
  await user.click(screen.getByRole('button', { name: 'Move to this account' }));
  expect(move.moveAccount).not.toHaveBeenCalled();
  expect(screen.getByText(/cannot be undone/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(move.moveAccount).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Move to this account' }));
  await user.click(screen.getByRole('button', { name: 'Move it' }));
  const [from, to] = move.moveAccount.mock.calls[0]!;
  expect([from.pubkey, to.pubkey]).toEqual([old.pubkey, now.pubkey]);
  expect(onMoved).toHaveBeenCalledOnce();
  expect(screen.getByText(/^Moved\./)).toBeTruthy();
});

test('a move that fails can be tried again', async () => {
  const { user, onMoved } = await setup();
  move.moveAccount.mockRejectedValue(new Error('no relay'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await user.click(screen.getByRole('button', { name: 'Move to this account' }));
  await user.click(screen.getByRole('button', { name: 'Move it' }));
  expect(await screen.findByText(/safe to try again/)).toBeTruthy();
  expect(onMoved).not.toHaveBeenCalled();
});

test('a person with one key sees nothing', async () => {
  const { container } = render(<EarlierKeys identity={await loadIdentity()} onMoved={() => {}} />);
  expect(container.textContent).toBe('');
});
