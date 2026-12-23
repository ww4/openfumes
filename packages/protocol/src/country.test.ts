import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { buildReportTemplate, buildStationPriceTemplate, COUNTRIES, countryOf, countryPricedIn, describePrice, isCountry, parseReport, parseStationPrice, unitsIn, type PriceLine, type StationState } from './index.js';

const sk = generateSecretKey();
const prices: PriceLine[] = [{ fuel: 'regular', mills: 1599, payment: 'credit' }, { fuel: 'propane', mills: 899, payment: 'cash' }];
const report = () => buildReportTemplate({
  stationId: 'osm:node/9', lat: 45.4, lon: -75.7, observedAt: 1796850000, createdAt: 1796850060, prices, country: 'CA', stationName: 'Example Gas',
});
const state: StationState = {
  stationId: 'osm:node/9', geohash: 'f244mk', currency: 'CAD', unit: 'l', pumps: [],
  prices: [{ fuel: 'regular', payment: 'credit', mills: 1599, observedAt: 1796850000, createdAt: 1796850100, reportId: 'a'.repeat(64), reporter: '', status: 'reported' }],
};
const stationPrice = () => buildStationPriceTemplate(state, 1796850100, 'v2');

test('a place that does not say is in the United States', () => {
  expect([countryOf({}), countryOf(undefined), countryOf({ country: 'CA' })]).toEqual(['US', 'US', 'CA']);
  expect(['US', 'CA', 'MX', 'toString', undefined].map(isCountry)).toEqual([true, true, false, false, false]);
});

test('every country can be told from its currency and unit', () => {
  for (const c of ['US', 'CA'] as const) expect(countryPricedIn(COUNTRIES[c])).toBe(c);
  expect(unitsIn('CA')).toEqual({ currency: 'CAD', unit: 'l' });
  expect(countryPricedIn({ currency: 'USD', unit: 'l' })).toBeNull();
  expect(countryPricedIn({})).toBeNull();
});

test('a Canadian report says so in its tags and in words, and parses', () => {
  const tpl = report();
  expect(tpl.tags).toContainEqual(['price', 'regular', '1.599']);
  expect(tpl.tags).toContainEqual(['currency', 'CAD']);
  expect(tpl.tags).toContainEqual(['unit', 'l']);
  expect(tpl.tags.at(-1)).toEqual(['alt', 'Fuel prices at Example Gas: Regular 159.9¢/L, Propane 89.9¢/L cash']);
  expect(parseReport(finalizeEvent(tpl, sk))).toMatchObject({ ok: true, value: { currency: 'CAD', unit: 'l', prices } });
});

test('a Canadian station price makes the round trip', () => {
  expect(parseStationPrice(finalizeEvent(stationPrice(), sk))).toEqual({ ok: true, value: state });
});

test.each([['USD', 'l'], ['CAD', 'gal'], ['EUR', 'l'], ['CAD', 'L'], ['', '']])('%s per %s is refused in a report and in a station price', (currency, unit) => {
  for (const [build, parse] of [[report, parseReport], [stationPrice, parseStationPrice]] as const) {
    const tpl = build();
    tpl.tags = tpl.tags.map((t) => (t[0] === 'currency' ? ['currency', currency] : t[0] === 'unit' ? ['unit', unit] : t));
    expect(parse(finalizeEvent(tpl, sk))).toEqual({ ok: false, error: `no prices are in ${currency} per ${unit}` });
  }
});

test('Canadian prices keep the digits that were reported', () => {
  expect(describePrice({ fuel: 'diesel', mills: 1700, payment: 'credit' }, 'CA')).toBe('Diesel 170.0¢/L');
});
