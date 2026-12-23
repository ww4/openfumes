import { shareText } from './share.js';

const regular = { fuel: 'regular' as const, mills: 3219, payment: 'credit' as const };
const diesel = { fuel: 'diesel' as const, mills: 5099, payment: 'cash' as const };

test('reads like a post', () => {
  expect(shareText({ stationName: 'Corner Market', place: 'US 50, Springfield', prices: [regular, diesel] }, null)).toBe(
    '⛽ Just updated the prices at Corner Market (US 50, Springfield)\n\nRegular $3.21⁹\nDiesel $5.09⁹ cash\n\n#OpenFumes #gasprices',
  );
});

test('works without a place, and links to the app only when the public can open it', () => {
  expect(shareText({ stationName: 'Marathon', place: null, prices: [regular] }, 'https://example.org')).toBe(
    '⛽ Just updated the price at Marathon\n\nRegular $3.21⁹\n\n#OpenFumes #gasprices\nhttps://example.org',
  );
});

test('a Canadian price is shared in cents a litre', () => {
  expect(shareText({ stationName: 'Example Gas', place: null, prices: [{ ...regular, mills: 1599 }], country: 'CA' }, null)).toContain('\nRegular 159.9¢/L\n');
});
