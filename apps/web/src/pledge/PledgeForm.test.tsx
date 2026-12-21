import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { generateSecretKey, getPublicKey, finalizeEvent, type Event } from 'nostr-tools/pure';
import { NotPublished } from '../outbox/publish.js';
import { PledgeForm } from './PledgeForm.js';
import { cancelPledge, publishPledge } from './pledges.js';

const sent = vi.hoisted(() => ({ events: [] as Event[], ok: true }));
vi.mock('../outbox/publish.js', async (original) => ({
  ...(await original<typeof import('../outbox/publish.js')>()),
  publish: async (e: Event) => { sent.events.push(e); return sent.ok; },
  publishNow: async (e: Event) => { sent.events.push(e); if (!sent.ok) throw new Error('refused'); },
}));
const SCORER = 'f'.repeat(64);
const scorer = vi.hoisted(() => ({ isUp: true }));
vi.mock('../api/client.js', async (original) => ({
  ...(await original<typeof import('../api/client.js')>()),
  getScorer: async () => { if (!scorer.isUp) throw new TypeError('Failed to fetch'); return { pubkey: SCORER, rules: 'v1' }; },
}));
beforeEach(() => { sent.events = []; sent.ok = true; scorer.isUp = true; });

const key = generateSecretKey();
const identity = { pubkey: getPublicKey(key), source: 'local' as const, fresh: true, sign: async (t: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(t, key) };
const station = { stationId: 'osm:node/1', lat: 38.5, lon: -89.8 };

function setup() {
  const onSubmit = vi.fn(async () => {});
  render(<PledgeForm fuel="diesel" onSubmit={onSubmit} onClose={() => {}} />);
  return { onSubmit, user: userEvent.setup() };
}

test.each([
  ['20', 'Pledge at least 21 sats.'],
  ['50001', 'Pledge at most 50,000 sats.'],
])('%s sats is refused', async (amount, message) => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Sats'), amount);
  await user.click(screen.getByRole('button', { name: 'Pledge' }));
  expect(screen.getByText(message)).toBeTruthy();
  expect(onSubmit).not.toHaveBeenCalled();
});

test('defaults to 7 days and the fuel chosen in the app', async () => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Sats'), '500');
  await user.click(screen.getByRole('button', { name: 'Pledge' }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ fuel: 'diesel', facility: null, sats: 500, days: 7 });
  expect(await screen.findByText(/^Pledged\./)).toBeTruthy();
});

test.each<[string, Error, RegExp]>([
  ['the server refuses it', new NotPublished('too many events'), /refused the pledge: too many events/],
  ['the server does not answer', new NotPublished(null), /did not answer.*your open pledges/],
  ['it could not be signed', new Error('declined'), /could not be signed/],
])('says when %s, and keeps what was typed', async (_name, problem, message) => {
  const { onSubmit, user } = setup();
  onSubmit.mockRejectedValue(problem);
  await user.type(screen.getByLabelText('Sats'), '500');
  await user.click(screen.getByRole('button', { name: 'Pledge' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(message);
  expect(screen.getByLabelText<HTMLInputElement>('Sats').value).toBe('500');
});

test('publishes nothing when the server does not say who the scorer is', async () => {
  scorer.isUp = false;
  await expect(publishPledge(identity, { ...station, fuel: null, sats: 500, days: 7 }, () => 1000)).rejects.toThrow(NotPublished);
  expect(sent.events).toEqual([]);
});

test('publishes one pledge event with the scorer, amount, fuel and expiry', async () => {
  await publishPledge(identity, { ...station, fuel: 'diesel', sats: 500, days: 7 }, () => 1000);
  expect(sent.events).toHaveLength(1);
  expect(sent.events[0]).toMatchObject({ kind: 3662, created_at: 1000 });
  expect(sent.events[0]!.tags).toEqual(expect.arrayContaining([['p', SCORER, '', 'scorer'], ['amount', '500'], ['fuel', 'diesel'], ['expires_at', String(1000 + 604_800)]]));
  sent.ok = false;
  await expect(publishPledge(identity, { ...station, fuel: null, sats: 500, days: 7 }, () => 1000)).rejects.toThrow();
});

test('cancelling names the pledge', async () => {
  await cancelPledge(identity, 'a'.repeat(64), () => 5);
  expect(sent.events[0]).toMatchObject({ kind: 5, tags: [['e', 'a'.repeat(64)], ['k', '3662']] });
});

test('can pledge for whoever settles whether semis can fill up, and says what happens next', async () => {
  const onSubmit = vi.fn(async () => {});
  render(<PledgeForm fuel="diesel" forTrucks onSubmit={onSubmit} onClose={() => {}} />);
  const user = userEvent.setup();
  expect(screen.getByText(/the second one to agree, yes or no/)).toBeTruthy();
  await user.type(screen.getByLabelText('Sats'), '300');
  await user.click(screen.getByRole('button', { name: 'Pledge' }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ fuel: null, facility: 'trucks', sats: 300, days: 7 });
  expect(await screen.findByText(/second driver agrees with the first/)).toBeTruthy();
});

test('a pledge for an answer goes out with a for tag and no fuel', async () => {
  await publishPledge(identity, { ...station, fuel: null, facility: 'trucks', sats: 300, days: 7 }, () => 1000);
  expect(sent.events[0]!.tags).toContainEqual(['for', 'trucks']);
  expect(sent.events[0]!.tags.some((t) => t[0] === 'fuel')).toBe(false);
});
