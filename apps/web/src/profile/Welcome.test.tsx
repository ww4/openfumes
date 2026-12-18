import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { hasAccount, type Identity } from '../identity/identity.js';
import { Welcome } from './Welcome.js';

const key = generateSecretKey();
const extension = (getKey = async () => getPublicKey(key)) => ({ getPublicKey: vi.fn(getKey), signEvent: async (t: EventTemplate) => finalizeEvent(t, key) });

test('without an extension, one tap makes an account here, and a signer app is on offer', async () => {
  const user = userEvent.setup();
  const onIdentity = vi.fn<(identity: Identity) => void>();
  render(<Welcome invited={false} onIdentity={onIdentity} />);
  expect(screen.queryByRole('button', { name: 'Use my Nostr account' })).toBeNull();
  expect(screen.getByText('Already use Nostr?')).toBeTruthy();
  expect(await hasAccount()).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Start fresh' }));
  await vi.waitFor(() => expect(onIdentity).toHaveBeenCalled());
  expect(onIdentity.mock.calls[0]![0]).toMatchObject({ source: 'local', fresh: true });
  expect(await hasAccount()).toBe(true);
});

test('with an extension, it is offered first, and asked for its account only once the person picks it', async () => {
  const user = userEvent.setup();
  const found = extension();
  vi.stubGlobal('nostr', found);
  const onIdentity = vi.fn<(identity: Identity) => void>();
  render(<Welcome invited onIdentity={onIdentity} />);
  expect(screen.getByText('Your beta invitation goes to the account you pick here.')).toBeTruthy();
  expect(found.getPublicKey).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Use my Nostr account' }));
  await vi.waitFor(() => expect(onIdentity).toHaveBeenCalled());
  expect(onIdentity.mock.calls[0]![0]).toMatchObject({ source: 'nip07', pubkey: getPublicKey(key) });
});

test('an extension that will not share its account leaves the choice open', async () => {
  const user = userEvent.setup();
  vi.stubGlobal('nostr', extension(async () => { throw new Error('locked'); }));
  const onIdentity = vi.fn<(identity: Identity) => void>();
  render(<Welcome invited={false} onIdentity={onIdentity} />);
  await user.click(screen.getByRole('button', { name: 'Use my Nostr account' }));
  expect((await screen.findByRole('alert')).textContent).toContain('did not share');
  expect(onIdentity).not.toHaveBeenCalled();
  expect(await hasAccount()).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Start fresh' }));
  await vi.waitFor(() => expect(onIdentity).toHaveBeenCalled());
  expect(onIdentity.mock.calls[0]![0].source).toBe('local');
});
