import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { nsecEncode } from 'nostr-tools/nip19';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { loadIdentity, type Identity } from '../identity/identity.js';
import { Account } from './Account.js';
import { AccountHelp } from './AccountHelp.js';

test('an account from another browser is used by pasting its backup key', async () => {
  const user = userEvent.setup();
  const onIdentity = vi.fn<(identity: Identity) => void>();
  const secret = generateSecretKey();
  render(<Account identity={await loadIdentity()} onIdentity={onIdentity} />);
  await user.click(screen.getByText('Restore from a backup key'));
  const field = screen.getByLabelText('Backup key');
  const use = screen.getByRole('button', { name: 'Use this account' });
  await user.type(field, 'npub1nope');
  await user.click(use);
  expect((await screen.findByRole('alert')).textContent).toContain('not a backup key');
  expect(onIdentity).not.toHaveBeenCalled();
  await user.clear(field);
  await user.type(field, nsecEncode(secret));
  await user.click(use);
  expect((await screen.findByRole('status')).textContent).toContain('Done');
  expect(onIdentity.mock.calls[0]![0].pubkey).toBe(getPublicKey(secret));
});

test('an account kept elsewhere offers no backup key, since this browser has none', async () => {
  const identity: Identity = { ...(await loadIdentity()), source: 'nip07', fresh: false };
  render(<Account identity={identity} onIdentity={() => {}} />);
  expect(screen.getByText(/kept by your Nostr extension/)).toBeTruthy();
  expect(screen.getByText(/save a copy from the extension/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Copy backup key' })).toBeNull();
});

test('the explanation uses no jargon for keys and leads back', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const { container } = render(<AccountHelp onClose={onClose} />);
  expect(container.textContent).toContain('reporting on 3 different days');
  expect(container.textContent).not.toMatch(/nsec|npub|NIP/);
  await user.click(screen.getByRole('button', { name: 'Back to your account' }));
  expect(onClose).toHaveBeenCalled();
});
