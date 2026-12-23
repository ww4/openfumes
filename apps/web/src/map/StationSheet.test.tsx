import type { StationView } from '@openfumes/scorer/views';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StationSheet } from './StationSheet.js';

beforeEach(() => vi.stubGlobal('fetch', async () => Response.json({ features: [{ properties: { street: 'Main Street', city: 'Springfield' } }] })));

const NOW = 1796850000;
const base: StationView = {
  id: 'osm:node/1', name: 'Corner Fuel', brand: 'Marathon', lat: 38.5, lon: -89.8, prices: [], estimate: { regular: 2951 }, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
};
const show = (station: StationView, onReport = () => {}) =>
  render(<StationSheet station={station} onReport={onReport} onPledge={() => {}} onClose={() => {}} now={() => NOW} />);

test('a station without reports shows dashes, never an estimate', () => {
  show(base);
  expect(screen.getByText('No reports yet')).toBeTruthy();
  expect(screen.getAllByText('No price')).toHaveLength(4);
  expect(screen.queryByText(/2\.95/)).toBeNull();
});

test('a price shows its age, status and payment type', () => {
  show({
    ...base, estimate: {},
    prices: [
      { fuel: 'regular', payment: 'cash', mills: 2899, observedAt: NOW - 80 * 3600, status: 'reported', freshness: 'stale', evidence: null },
      { fuel: 'diesel', payment: 'credit', mills: 3999, observedAt: NOW - 3600, status: 'confirmed', freshness: 'fresh', evidence: null },
    ],
  });
  expect(screen.getByText('$2.899')).toBeTruthy();
  expect(screen.getByText(/3 days ago/)).toBeTruthy();
  expect(screen.getByText('Regular, cash')).toBeTruthy();
  expect(screen.getByText(/Confirmed/)).toBeTruthy();
  expect(screen.queryByText('No reports yet')).toBeNull();
});

test('a station in Canada shows cents a litre, also for a pump that charged something else', () => {
  show({
    ...base, country: 'CA', currency: 'CAD', unit: 'l', estimate: {}, clearanceIn: 174,
    prices: [{ fuel: 'regular', payment: 'credit', mills: 1609, observedAt: NOW - 3600, status: 'reported', freshness: 'fresh', evidence: null }],
    pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 1599, paidMills: 1609, observedAt: NOW - 3600, people: 1 }],
  });
  expect(screen.getAllByText('160.9 cents a litre')).toHaveLength(2);
  expect(screen.getByText('159.9 cents a litre')).toBeTruthy();
  expect(screen.getByText(/clearance 4\.4 m/)).toBeTruthy();
  expect(document.body.textContent).not.toContain('$');
});

test('an expired price is not shown as a price', () => {
  show({ ...base, prices: [{ fuel: 'regular', payment: 'credit', mills: 2111, observedAt: NOW - 20 * 86400, status: 'reported', freshness: 'expired', evidence: null }] });
  expect(screen.queryByText('$2.111')).toBeNull();
  expect(screen.getAllByText('No price')).toHaveLength(4);
});

test('shows the pot, who pledged it and what they have paid before', async () => {
  const pledge = (sats: number, paid: number, lapsed: number, fuel: string | null) => ({ id: String(sats), pubkey: 'a'.repeat(64), sats, fuel, record: { open: 1, paid, lapsed, verified: paid === 12 } });
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(String(url).includes('/v1/people') ? { name: 'joe' } : String(url).includes('/v1/pledges') ? [pledge(1000, 0, 0, null), pledge(400, 3, 1, 'diesel'), pledge(100, 12, 0, null)] : { features: [] }));
  const { container } = show({ ...base, potSats: 1500, verifiedSats: 100, pledgeCount: 3 });
  expect(container.querySelector('.pot-total')!.textContent).toMatch(/100 sats reward.*1,400 sats reward, not verified.*for reporting a price, pledged by 3 people/);
  expect(await screen.findByText('New, has not paid anyone yet')).toBeTruthy();
  expect(screen.getByText('Paid 3 of 4')).toBeTruthy();
  expect(screen.getAllByText('Verified')).toHaveLength(1);
  // The badge belongs to the person, not to the amount.
  await vi.waitFor(() => expect(screen.getAllByText('joe')).toHaveLength(3));
  expect(screen.getByText('Verified').closest('.person')!.textContent).toMatch(/^joe Verified npub1/);
  expect(screen.getByText('Verified').closest('li')!.textContent).toContain('Paid 12 of 12');
  expect(screen.getByText('400 sats reward, not verified')).toBeTruthy();
  expect(screen.getAllByText('100 sats reward')).toHaveLength(2); // in the total, and from the one verified pledger
  expect(container.textContent).not.toMatch(/guarantee/i);
});

test('one pledger is said once, not as a total and again as a pledge', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(String(url).includes('/v1/people') ? { name: 'joe' } : String(url).includes('/v1/pledges')
      ? [{ id: '1', pubkey: 'a'.repeat(64), sats: 21, fuel: 'regular', record: { open: 1, paid: 0, lapsed: 0, verified: false } }]
      : { features: [] }));
  const { container } = show({ ...base, potSats: 21, verifiedSats: 0, pledgeCount: 1 });
  await vi.waitFor(() => expect(container.querySelector('.pot-total')!.textContent).toMatch(/21 sats reward, not verified.*for reporting the regular price$/));
  expect(screen.getAllByText('21 sats reward, not verified')).toHaveLength(1);
  expect(container.textContent).not.toMatch(/pledged by/);
  expect(await screen.findByText('New, has not paid anyone yet')).toBeTruthy();
});

test('shows where it is and links to directions', async () => {
  show(base);
  expect(await screen.findByText('Main Street, Springfield')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Directions' }).getAttribute('href')).toContain('38.5');
});

test('the report button opens the form', async () => {
  const onReport = vi.fn();
  show(base, onReport);
  await userEvent.click(screen.getByRole('button', { name: 'Report prices' }));
  expect(onReport).toHaveBeenCalledOnce();
});

test('warns about a pump that showed one price and charged another', () => {
  show({
    ...base,
    prices: [{ fuel: 'regular', payment: 'credit', mills: 3099, observedAt: NOW - 600, status: 'reported', freshness: 'fresh', evidence: 'receipt' }],
    pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: NOW - 600, people: 1 }],
  });
  expect(screen.getByText(/Check the pump/).textContent).toMatch(/showed \$3\.899.* for Regular but charged \$3\.099.*one driver says/);
  expect(screen.getByText(/From a receipt/)).toBeTruthy();
});

test('says what a truck stop has, and the way to its truck pumps', () => {
  show({ ...base, facilities: { trucks: true, def: true, showers: false }, facilitySuggestions: [{ facility: 'atm', has: true, by: 'x' }], truckPumps: { lat: 38.6, lon: -89.9 }, clearanceIn: 174, phone: '+1-502-555-0100', hours: 'Mo-Su 06:00-22:00' });
  const facts = screen.getByRole('region', { name: 'At this station' });
  expect([...facts.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['DEF', 'ATMOne driver says', 'Semi trucks', 'No showers']);
  expect(facts.textContent).toContain('Truck pump clearance 14′ 6″');
  expect(facts.textContent).toContain('Daily 6 AM to 10 PM');
  expect(screen.getByRole('link', { name: '(502) 555-0100' }).getAttribute('href')).toBe('tel:+15025550100');
  expect(screen.getByRole('link', { name: 'Directions to the truck pumps' }).getAttribute('href')).toContain('38.6');
  expect(screen.getByRole('link', { name: 'This station on OpenStreetMap' }).getAttribute('href')).toBe('https://www.openstreetmap.org/node/1');
  expect(screen.getByRole('link', { name: 'Who changed it' }).getAttribute('href')).toBe('https://www.openstreetmap.org/node/1/history');
});

test('says nothing about facilities when nothing is known', () => {
  show(base);
  expect(screen.queryByRole('region', { name: 'At this station' })).toBeNull();
});

test('a station known to sell DEF has a line for its price', () => {
  show({ ...base, facilities: { def: true } });
  expect(screen.getAllByText('No price')).toHaveLength(5);
});

test('in truck mode diesel and DEF come first, DEF only where it is sold', () => {
  const sheet = (station: StationView) => render(<StationSheet station={station} trucks onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} />);
  sheet({ ...base, facilities: { def: true } });
  expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Diesel', 'DEF', 'Regular', 'Midgrade', 'Premium']);
  cleanup();
  sheet(base);
  expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Diesel', 'Regular', 'Midgrade', 'Premium']);
});

test('a fuel is listed where it is sold, and a usual one is left out where it is not', () => {
  show({ ...base, facilities: { diesel: false, kerosene: true }, facilitySuggestions: [{ facility: 'ethanol_free', has: true, by: 'x' }, { facility: 'propane', has: false, by: 'y' }] });
  expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Regular', 'Midgrade', 'Premium', 'Ethanol-free', 'Kerosene']);
});

test('in truck mode what trucks need comes first', () => {
  render(<StationSheet station={{ ...base, facilities: { trucks: true, store: true, cash: true } }} trucks onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} />);
  const facts = screen.getByRole('region', { name: 'At this station' });
  expect([...facts.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Semi trucks', 'Store', 'Takes cash']);
});

test('the pencil opens the editor in place, and closes it again', async () => {
  const user = userEvent.setup();
  render(<StationSheet station={{ ...base, facilities: { store: true } }} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} facts={(done) => <button type="button" onClick={() => done('Sent.')}>Editor</button>} />);
  const pencil = screen.getByRole('button', { name: 'Add or correct what is here' });
  expect(pencil.getAttribute('aria-expanded')).toBe('false');
  await user.click(pencil);
  expect(screen.queryByText('Store')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Editor' }));
  expect(screen.getByRole('status').textContent).toBe('Sent.');
  expect(screen.getByText('Store')).toBeTruthy();
});

test('a station that nobody has described still has the pencil', () => {
  render(<StationSheet station={base} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} facts={() => null} />);
  expect(screen.getByText(/Nobody has said what is here yet/)).toBeTruthy();
});

test("a truck stop from a chain's list says where that came from, and Confirm it opens the editor to confirm", async () => {
  const opened: boolean[] = [];
  const facts = (_done: (note: string | null) => void, confirm: boolean) => { opened.push(confirm); return <p>Editor</p>; };
  render(<StationSheet station={{ ...base, brand: "Love's", facilities: { trucks: true }, trucksFrom: 'chain', chain: { name: "Love's", url: 'https://www.loves.com/1' } }} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} facts={facts} />);
  expect(screen.getByText(/Truck stop info from Love's store list\./)).toBeTruthy();
  expect(screen.getByText(/From Love's store list/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Store page' }).getAttribute('href')).toBe('https://www.loves.com/1');
  expect(screen.queryByText('Unconfirmed truck stop')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Confirm it' }));
  expect(opened).toEqual([true]);
  expect(screen.getByText('Editor')).toBeTruthy();
});

test('a truck stop that only a chain has is marked unconfirmed, without links to OpenStreetMap', () => {
  show({ ...base, id: 'atp:cat_scale_ca_us/9', name: 'Pilot Travel Center', brand: 'Pilot Travel Center', nameSource: 'chain', facilities: { trucks: true }, trucksFrom: 'chain', chain: { name: 'CAT Scale' }, unconfirmed: true });
  expect(screen.getByText('Unconfirmed truck stop')).toBeTruthy();
  expect(screen.getByText(/It's on the CAT Scale list, but not on OpenStreetMap yet\./)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirm it' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'This station on OpenStreetMap' })).toBeNull();
  expect(screen.getByRole('link', { name: 'All The Places' })).toBeTruthy();
});

test('a truck stop that OpenStreetMap marks says nothing about a list', () => {
  show({ ...base, facilities: { trucks: true }, trucksFrom: 'osm', chain: { name: "Love's" } });
  expect(screen.queryByText(/store list/)).toBeNull();
});

test("a name from a store list says whose list it is", () => {
  show({ ...base, name: 'Frankfort Truck Stop (Midway)', brand: null, nameSource: 'list', nameFrom: 'Valero' });
  expect(screen.getByText("Name from Valero's store list")).toBeTruthy();
  expect(screen.queryByText('Name not confirmed yet')).toBeNull();
});

const LOVES = 'https://www.loves.com/locations/il/town/loves-travel-stop-town-1';
const loves: StationView = { ...base, name: "Love's", brand: "Love's", facilities: { trucks: true }, trucksFrom: 'chain', chain: { name: "Love's", url: LOVES }, pricePage: { chain: "Love's", site: 'loves.com', url: LOVES } };
const priced = (hours: number, freshness: 'fresh' | 'aging'): StationView => ({ ...loves, prices: [{ fuel: 'diesel', payment: 'credit', mills: 3999, observedAt: NOW - hours * 3600, status: 'reported', freshness, evidence: null }] });

test("without a price from the last day, one link goes to the store's own page, beside the app", async () => {
  for (const station of [loves, priced(30, 'aging')]) {
    const onLeave = vi.fn();
    const { container } = render(<StationSheet station={station} onLeave={onLeave} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} />);
    const link = screen.getByRole('link', { name: "See prices on loves.com Love's posts this station's prices on its own website. Opens in a new tab" });
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([LOVES, '_blank', 'noopener noreferrer']);
    expect(container.querySelectorAll(`a[href="${LOVES}"]`)).toHaveLength(1);
    // Before the prices, for eyes and screen readers alike
    expect(link.compareDocumentPosition(container.querySelector('.prices')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    link.addEventListener('click', (e) => e.preventDefault());
    await userEvent.click(link);
    expect(onLeave).toHaveBeenCalledOnce();
    cleanup();
  }
});

test("with a price from the last day, the store's page is only the small link lower down", () => {
  show(priced(2, 'fresh'));
  expect(screen.queryByRole('link', { name: /See prices on/ })).toBeNull();
  expect(screen.getByRole('link', { name: 'Store page' }).getAttribute('href')).toBe(LOVES);
});

test('says how to find the prices on the page, when they are not in sight at once', () => {
  const says = { below: 'Scroll down there to see them.', first: 'It should be the first one listed.', all: 'Look for this one there.', pick: 'Look up this station there to see them.' } as const;
  for (const [kind, words] of Object.entries(says)) {
    show({ ...loves, pricePage: { ...loves.pricePage!, kind: kind as keyof typeof says } });
    expect(screen.getByRole('link', { name: /See prices on/ }).textContent).toContain(words);
    cleanup();
  }
});

test('near the border a price is also said in the units of the other side, and who set the rate', () => {
  render(<StationSheet station={{ ...base, country: 'CA', prices: [{ fuel: 'regular', payment: 'credit', mills: 3599, observedAt: NOW - 3600, status: 'reported', freshness: 'fresh', evidence: null }] }} rate={{ usdCad: 1.4347, date: '2026-12-22' }} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => NOW} />);
  expect(screen.getByText('359.9 cents a litre')).toBeTruthy();
  expect(screen.getByText('about US $9.50 a gallon')).toBeTruthy();
  expect(screen.getByText(/Bank of Canada's exchange rate of December 22/)).toBeTruthy();
});

describe('official prices', () => {
  const seven = Date.parse('2026-12-23T12:00:00Z') / 1000;
  const quebec: StationView = {
    ...base, country: 'CA', estimate: {}, official: { source: "Régie de l'énergie", date: '2026-12-23', observedAt: seven, freshness: 'fresh', prices: [{ fuel: 'regular', mills: 1419 }, { fuel: 'premium', mills: 1689 }] },
  };
  const at = (station: StationView) => render(<StationSheet station={station} onReport={() => {}} onPledge={() => {}} onClose={() => {}} now={() => seven + 5 * 3600} />);

  test('say whose they are and of when, with a link to the source and its licence', () => {
    at(quebec);
    expect(screen.getByText('141.9 cents a litre')).toBeTruthy();
    expect(screen.getAllByText("Régie de l'énergie, 7:00 this morning")).toHaveLength(2);
    expect(screen.getByRole('link', { name: "Régie de l'énergie du Québec" }).getAttribute('href')).toContain('donneesquebec.ca');
    expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toBeTruthy();
    expect(screen.queryByText('No reports yet')).toBeNull();
  });

  test('give way to what a driver saw later, and the rest stay', () => {
    at({ ...quebec, prices: [{ fuel: 'regular', payment: 'credit', mills: 1479, observedAt: seven + 4 * 3600, status: 'reported', freshness: 'fresh', evidence: null }] });
    expect(screen.getByText('147.9 cents a litre')).toBeTruthy();
    expect(screen.queryByText('141.9 cents a litre')).toBeNull();
    expect(screen.getAllByText("Régie de l'énergie, 7:00 this morning")).toHaveLength(1);
  });

  test('are not credited where none is shown', () => {
    at({ ...quebec, official: undefined as never });
    expect(screen.queryByText(/Régie/)).toBeNull();
  });
});
