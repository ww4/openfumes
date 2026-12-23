import { convertedPrice, rateNote } from './exchange.js';

const rate = { usdCad: 1.4347, date: '2026-12-22' };

test('says about what a price is on the other side', () => {
  expect(convertedPrice(1599, 'CA', 'US', rate)).toBe('about US $4.22 a gallon');
  expect(convertedPrice(2899, 'US', 'CA', rate)).toBe('about 109.9¢/L Canadian');
});

test('names the bank and the day', () => {
  expect(rateNote(rate)).toBe("Prices across the border are compared at the Bank of Canada's exchange rate of December 22.");
});
