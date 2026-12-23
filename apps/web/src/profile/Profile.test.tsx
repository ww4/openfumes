import type { ClaimView, PastReport } from '@openfumes/scorer/views';
import { act, render, screen } from '@testing-library/react';
import { loadIdentity } from '../identity/identity.js';
import { unixNow } from '../format.js';
import { Profile } from './Profile.js';

const goTo = (hash: string) => act(async () => { location.hash = hash; dispatchEvent(new HashChangeEvent('hashchange')); });
afterEach(() => { history.replaceState(null, '', '/'); dispatchEvent(new HashChangeEvent('hashchange')); });

const now = unixNow();
const claim = (id: string, sats: number, status: ClaimView['status']) => ({ id, sats, status, stationName: 'Shell', createdAt: now - 86_400 * 3 }) as ClaimView;
const REPORTS: PastReport[] = [
  {
    id: 'r1', observedAt: now - 3600, place: 'Marathon', points: 10, charge: null,
    prices: [{ fuel: 'regular', payment: 'credit', mills: 2899, rejected: null }, { fuel: 'diesel', payment: 'credit', mills: 9000, rejected: 'out_of_band' }],
  },
  { id: 'r2', observedAt: now - 7200, place: 'City Garage', points: 0, prices: [], charge: { speed: 'fast', cost: { unit: 'kwh', mills: 480, session: 0 } } },
];

async function show(answers: { claims?: ClaimView[]; reports?: PastReport[] | null }) {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.split('?')[0]!.endsWith('/reports')) return answers.reports ? Response.json(answers.reports) : new Response(null, { status: 502 });
    if (url.startsWith('/v1/claims')) return Response.json(answers.claims ?? []);
    if (url.startsWith('/v1/reporters/')) return Response.json({ points: 30, accepted: 3, days: 2 });
    if (url.startsWith('/v1/pledgers/')) return Response.json({ open: 0, paid: 0, lapsed: 0, verified: false });
    if (url.startsWith('/v1/people/')) return Response.json({ name: null });
    return Response.json([]);
  });
  const identity = await loadIdentity();
  await act(async () => { render(<Profile identity={identity} waiting={0} walletConnected={false} onWallet={() => {}} onIdentity={() => {}} onShowStation={() => {}} />); });
}

test('the menu leads to a page for each part, and back', async () => {
  await show({});
  const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
  expect(links).toEqual(['#you/account', '#you/history', '#you/watch', '#you/payment', '#you/about', '#faq']);
  for (const [hash, title] of [['#you/account', 'Account'], ['#you/history', 'History'], ['#you/watch', 'Watch lists'], ['#you/payment', 'Payment']] as const) {
    await goTo(hash);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(title);
  }
  await goTo('#faq/rewards'); // lies over the page, which stays
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Payment');
  await goTo('');
  expect(screen.getByRole('navigation', { name: 'You' })).toBeTruthy();
});

test('the history shows what was reported, why something did not count, and only sums what was paid', async () => {
  await show({ reports: REPORTS, claims: [claim('c1', 1000, 'paid'), claim('c2', 250, 'paid'), claim('c3', 500, 'unpaid')] });
  await goTo('#you/history');
  expect((await screen.findByText(/collected/)).textContent).toBe('1,250 sats collected');
  expect(screen.getByText('Why am I not paid yet?')).toBeTruthy();
  expect(await screen.findByText('Marathon')).toBeTruthy();
  expect(screen.getByText(/Not counted, because it was far from the usual price there/)).toBeTruthy();
  expect(screen.getByText('48¢/kWh')).toBeTruthy();
});

test('a Canadian price in the history is in cents a litre', async () => {
  await show({ reports: [{ ...REPORTS[0]!, currency: 'CAD', unit: 'l', prices: [{ fuel: 'regular', payment: 'credit', mills: 1599, rejected: null }] }] });
  await goTo('#you/history');
  expect(await screen.findByText('159.9 cents a litre')).toBeTruthy();
});

test('the history says so when the server does not answer, instead of looking empty', async () => {
  await show({ reports: null });
  await goTo('#you/history');
  expect(await screen.findByText(/your reports cannot be shown/)).toBeTruthy();
  expect(screen.queryByText(/Nothing yet/)).toBeNull();
});
