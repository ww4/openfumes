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

const pricePage = { chain: 'Marathon', site: 'marathonfuel.com', url: 'https://www.marathonfuel.com/stations?at=1', kind: 'first' as const };
const NOTICE = "This station's prices may already be online";

test('says that the prices may be online already, with the link, before someone pays for one', async () => {
  const [onSubmit, onLeave] = [vi.fn(async () => {}), vi.fn()];
  render(<PledgeForm fuel="diesel" pricePage={pricePage} onLeave={onLeave} onSubmit={onSubmit} onClose={() => {}} />);
  const user = userEvent.setup();
  const notice = screen.getByText(NOTICE);
  expect(notice.compareDocumentPosition(screen.getByLabelText('Sats')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText('Marathon posts them on its website, so you can check for free. If you pledge, someone may just copy the price from there.')).toBeTruthy();
  const link = screen.getByRole('link', { name: 'See prices on marathonfuel.com This station should be the first one listed. Opens in a new tab' });
  expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual([pricePage.url, '_blank']);
  link.addEventListener('click', (e) => e.preventDefault());
  await user.click(link);
  expect(onLeave).toHaveBeenCalledOnce();
  await user.type(screen.getByLabelText('Sats'), '500');
  expect(screen.queryByRole('button', { name: 'Pledge' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Pledge anyway' }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ fuel: 'diesel', facility: null, sats: 500, days: 7 });
});

test.each([
  ['store', /^See prices on marathonfuel\.com\s↗\sOpens in a new tab$/],
  ['below', /Scroll down there to see the prices\./],
  ['all', /All its stations are on one page\. Look for this one there\./],
  ['pick', /Look up this station there to see its prices\./],
] as const)('the link says how to find the prices, and not again whose they are: %s', (kind, words) => {
  render(<PledgeForm fuel="diesel" pricePage={{ chain: 'Marathon', site: 'marathonfuel.com', url: pricePage.url, ...(kind !== 'store' && { kind }) }} onSubmit={async () => {}} onClose={() => {}} />);
  const { textContent } = screen.getByRole('link', { name: /See prices on/ });
  expect(textContent).toMatch(words);
  expect(textContent).not.toContain('posts');
});

test('says nothing of prices online for a pledge on whether semis can fill up, also after switching', async () => {
  render(<PledgeForm fuel="diesel" forTrucks pricePage={pricePage} onSubmit={async () => {}} onClose={() => {}} />);
  const user = userEvent.setup();
  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.getByRole('button', { name: 'Pledge' })).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('For'), 'any');
  expect(screen.getByText(NOTICE)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Pledge anyway' })).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('For'), 'trucks');
  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.getByRole('button', { name: 'Pledge' })).toBeTruthy();
});

test('a station whose prices are not online has no such notice', () => {
  setup();
  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
