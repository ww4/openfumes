import { readPrice, toChargers, type AfdcStation } from './chargers.js';

const none = { power_kw: null, port_count: 0 };
const station = (over: Partial<AfdcStation> = {}): AfdcStation => ({
  id: 7, fuel_type_code: 'ELEC', status_code: 'E', access_code: 'public', station_name: ' City Garage ',
  street_address: '1 Main St', city: 'Springfield', state: 'IL', latitude: 38.5, longitude: -89.8,
  access_days_time: '24 hours daily', restricted_access: false, ev_network: 'RED_E', ev_pricing: '$0.40 per kWh',
  ev_charging_units: [
    { charging_level: '2', connectors: { J1772: { power_kw: 6.5, port_count: 2 }, TESLA: none } },
    { charging_level: 'dc_fast', connectors: { J1772COMBO: { power_kw: 350, port_count: 1 }, CHADEMO: { power_kw: 50, port_count: 1 } } },
    { charging_level: 'dc_fast', connectors: { J1772COMBO: { power_kw: 350, port_count: 1 } } },
  ],
  ...over,
});

test('turns a federal record into a charger, with equal ports counted together and the fastest first', () => {
  expect(toChargers([station()])).toEqual([{
    id: 'afdc:7', name: 'City Garage', network: expect.not.stringMatching('_'), address: '1 Main St, Springfield, IL', lat: 38.5, lon: -89.8,
    hours: '24 hours daily', customersOnly: false, teslaOnly: false,
    ports: [
      { plug: 'ccs', kw: 350, fast: true, count: 2 },
      { plug: 'chademo', kw: 50, fast: true, count: 1 },
      { plug: 'j1772', kw: 6.5, fast: false, count: 2 },
    ],
    price: { text: '$0.40 per kWh', free: false, perKwh: 400, perHour: null },
  }]);
});

test.each<[string, Partial<AfdcStation>]>([
  ['private', { access_code: 'private' }],
  ['closed or planned', { status_code: 'T' }],
  ['without a position', { latitude: null }],
  ['with only a household socket', { ev_charging_units: [{ charging_level: '1', connectors: { NEMA515: { power_kw: 1, port_count: 1 } } }] }],
  ['for another fuel', { fuel_type_code: 'E85' }],
])('leaves out a station that is %s', (_name, over) => {
  expect(toChargers([station(over)])).toEqual([]);
});

test('says when a charger is only for some drivers, and when it is on no network', () => {
  expect(toChargers([station({ access_days_time: '24 hours daily. Open to Teslas only.', restricted_access: true, ev_network: 'Non-Networked' })])[0])
    .toMatchObject({ teslaOnly: true, customersOnly: true, network: null });
});

test.each([
  ['Free', { free: true }], ['FREE', { free: true }], ['$0.00 per kWh', { free: true, perKwh: null }],
  ['$0.48 per kWh', { perKwh: 480 }], ['$0.255/kWh Energy Fee', { perKwh: 255 }], ['$.30 per kWh', { perKwh: 300 }],
  ['$2 per hour', { perHour: 2000 }], ['$1.50/hr', { perHour: 1500 }],
])('reads %s', (text, expected) => {
  expect(readPrice(text)).toEqual({ text, free: false, perKwh: null, perHour: null, ...expected });
});

test.each([
  'Free; parking fee', '$0.45 per kWh from 4pm-9pm; $0.30 per kWh all other times', '$0.50 per kWh + $1 connection',
  '$1.00-$5.00/Hr Variable Parking Fee', '$1.50/Hr Parking Fee', 'Dynamic EV pricing rates',
])('keeps the words of %s, without guessing an amount', (text) => {
  expect(readPrice(text)).toEqual({ text, free: false, perKwh: null, perHour: null });
});

test('no price is no price', () => {
  expect([readPrice(null), readPrice('  ')]).toEqual([null, null]);
});
