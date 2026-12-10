import type { ChargeCost } from '@openfumes/protocol';
import type { ChargerView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chargerMark } from '../map/marks.js';
import { ChargerList } from './ChargerList.js';
import { ChargerSheet } from './ChargerSheet.js';
import { ChargeReportForm } from './ChargeReportForm.js';
import { chargePriceLabel, costLabel, readCost, shortChargePrice, shortCost } from './price.js';

const NOW = 1796850000;
const price = (over: object) => ({ text: 'as posted', free: false, perKwh: null, perHour: null, ...over });
const charger = (over: Partial<ChargerView> = {}): ChargerView => ({
  id: 'afdc:1', name: 'City Garage', network: 'Tesla', address: '1 Main St, Springfield, IL', lat: 38.5, lon: -89.8, hours: '24 hours daily',
  customersOnly: false, teslaOnly: false, price: price({ perKwh: 480 }),
  ports: [{ plug: 'nacs', kw: 250, fast: true, count: 8 }, { plug: 'j1772', kw: null, fast: false, count: 1 }], reported: [], ...over,
});

test.each([
  [{ perKwh: 480 }, '48¢', '48¢/kWh'], [{ perKwh: 255 }, '25.5¢', '25.5¢/kWh'], [{ perKwh: 1100 }, '$1.10', '$1.10/kWh'],
  [{ perHour: 2000 }, '$2/hr', '$2/hr'], [{ perHour: 500 }, '50¢/hr', '50¢/hr'], [{ free: true }, 'Free', 'Free'], [{}, null, null],
])('%j is shown as %s and %s', (over, short, label) => {
  expect(shortChargePrice(price(over))).toBe(short);
  expect(chargePriceLabel(price(over))).toBe(label);
});

test('the map shows the network, the power and the price, and puts the fastest on top', () => {
  expect(chargerMark(charger())).toMatchObject({ name: 'Tesla', break: '\n250 kW', price: '48¢', state: 'fresh' });
  const slow = chargerMark(charger({ network: null, price: null, ports: [{ plug: 'j1772', kw: null, fast: false, count: 1 }] }));
  expect(slow).toMatchObject({ name: 'City Garage', break: '', price: '- - -', state: 'none' });
  expect(chargerMark(charger()).order).toBeLessThan(slow.order);
});

test("a charger's page lists its plugs, and warns who may not use it", () => {
  render(<ChargerSheet charger={charger({ teslaOnly: true, customersOnly: true })} onReport={() => {}} onClose={() => {}} now={() => NOW} />);
  expect(screen.getByText('48¢/kWh')).toBeTruthy();
  expect(screen.getByText('NACS (Tesla)').nextSibling!.textContent).toBe('250 kW fast × 8');
  expect(screen.getByText('J1772').nextSibling!.textContent).toBe('Slow × 1');
  expect(screen.getByText('Open to Teslas only.')).toBeTruthy();
  expect(screen.getByText(/For customers/)).toBeTruthy();
});

test("a price that is not simple is given in the operator's words", () => {
  render(<ChargerSheet charger={charger({ price: price({ text: '$0.45 peak, $0.30 off-peak' }) })} onReport={() => {}} onClose={() => {}} now={() => NOW} />);
  expect(screen.getByText('$0.45 peak, $0.30 off-peak')).toBeTruthy();
});

test('a missing price is not made up', () => {
  render(<ChargerSheet charger={charger({ price: null })} onReport={() => {}} onClose={() => {}} now={() => NOW} />);
  expect(screen.getByText(/No price yet/)).toBeTruthy();
});

test('choosing a plug and fast only asks for those, and is remembered', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string) => Response.json([charger()])));
  const onFilter = vi.fn();
  render(<ChargerList here={[-89.8, 38.5]} isDevice filter={{ plug: 'nacs', fast: true }} onFilter={onFilter} onSelect={() => {}} />);
  expect(await screen.findByText('City Garage')).toBeTruthy();
  expect(vi.mocked(fetch).mock.calls[0]![0]).toContain('&plug=nacs&fast=1');
  await userEvent.selectOptions(screen.getByLabelText('Plug'), 'ccs');
  expect(onFilter).toHaveBeenCalledExactlyOnceWith({ plug: 'ccs', fast: true });
  expect(localStorage.getItem('openfumes-plug')).toBe('ccs');
});

const kwh = (mills: number, session = 0): ChargeCost => ({ unit: 'kwh', mills, session });
const report = (cost: ChargeCost, over: Partial<ChargerView['reported'][number]> = {}): ChargerView['reported'][number] =>
  ({ speed: 'fast', cost, observedAt: NOW - 7200, status: 'reported', freshness: 'fresh', ...over });

test.each<[ChargeCost, string, string]>([
  [kwh(480), '48¢', '48¢/kWh'], [kwh(480, 1000), '48¢+', '48¢/kWh + $1 to start'],
  [{ unit: 'minute', mills: 200, session: 0 }, '20¢/min', '20¢/min'], [{ unit: 'free' }, 'Free', 'Free'],
])('%j from a driver is shown as %s and %s', (cost, short, label) => {
  expect(shortCost(cost)).toBe(short);
  expect(costLabel(cost)).toBe(label);
});

test.each<[string, 'kwh' | 'minute' | 'hour', string, ChargeCost | null]>([
  ['0.48', 'kwh', '', kwh(480)], ['.48', 'kwh', '', kwh(480)], ['$0.48', 'kwh', '1', kwh(480, 1000)], ['48', 'kwh', '', kwh(480)], ['48¢', 'kwh', '', kwh(480)],
  ['25.5¢', 'kwh', '', kwh(255)], ['2', 'hour', '', { unit: 'hour', mills: 2000, session: 0 }],
  ['', 'kwh', '', null], ['abc', 'kwh', '', null], ['0', 'kwh', '', null], ['4.80', 'kwh', '', null], ['0.48', 'kwh', 'x', null], ['0.48', 'kwh', '99', null],
])('typing %j %s with the fee %j is read right', (amount, unit, fee, expected) => {
  const read = readCost(unit, amount, fee);
  expect('cost' in read ? read.cost : null).toEqual(expected);
});

test("a driver's price comes before the operator's, until it expires", () => {
  const c = charger({ reported: [report(kwh(550), { freshness: 'aging', status: 'confirmed' })] });
  expect(chargerMark(c)).toMatchObject({ price: '55¢', state: 'aging' });
  const { unmount } = render(<ChargerSheet charger={c} onReport={() => {}} onClose={() => {}} now={() => NOW} />);
  expect(screen.getByText('55¢/kWh')).toBeTruthy();
  expect(screen.getByText('Confirmed, 2 hr ago')).toBeTruthy();
  expect(screen.getByText("The operator's listed price: 48¢/kWh")).toBeTruthy();
  unmount();
  expect(chargerMark(charger({ reported: [report(kwh(550), { freshness: 'expired' })] }))).toMatchObject({ price: '48¢', state: 'fresh' });
});

describe('reporting a price', () => {
  function setup(over: Partial<ChargerView> = {}) {
    const onSubmit = vi.fn(async (_answer: object) => ({ left: 0 }));
    render(<ChargeReportForm charger={charger(over)} onSubmit={onSubmit} onClose={() => {}} />);
    return { onSubmit, user: userEvent.setup() };
  }

  test('says back what will be sent, and sends it for the chosen chargers', async () => {
    const { onSubmit, user } = setup();
    await user.click(screen.getByLabelText('Slow'));
    await user.type(screen.getByLabelText('Price per kWh'), '48');
    await user.type(screen.getByLabelText(/Fee to start/), '1');
    expect(screen.getByText('48¢/kWh + $1 to start')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Report price' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ speed: 'slow', cost: kwh(480, 1000) });
    expect(await screen.findByText('Sent. Thanks for reporting.')).toBeTruthy();
  });

  test('a mistyped price is caught, and a free charger needs none', async () => {
    const { onSubmit, user } = setup();
    await user.type(screen.getByLabelText('Price per kWh'), '4.80');
    await user.click(screen.getByRole('button', { name: 'Report price' }));
    expect(screen.getByRole('alert').textContent).toContain('does not look right');
    expect(onSubmit).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('How it is priced'), 'free');
    await user.click(screen.getByRole('button', { name: 'Report price' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ speed: 'fast', cost: { unit: 'free' } });
  });

  test('a price that has not changed takes one tap', async () => {
    const { onSubmit, user } = setup({ reported: [report(kwh(550))] });
    await user.click(screen.getByRole('button', { name: 'Still 55¢/kWh' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ speed: 'fast', cost: kwh(550) });
  });
});
