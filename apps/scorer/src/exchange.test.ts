import { convertMills } from '@openfumes/protocol';
import { openDb } from './db.js';
import { fetchRate, parseRate, RateBook } from './exchange.js';

const answer = (d: string, v: string) => ({ observations: [{ d, FXUSDCAD: { v } }] });
const at = (date: string) => Date.parse(`${date}T12:00:00Z`) / 1000;

test('reads the newest rate the Bank of Canada gives', async () => {
  expect(parseRate(answer('2026-12-22', '1.4347'))).toEqual({ usdCad: 1.4347, date: '2026-12-22' });
  expect(await fetchRate('https://bank.example', async () => Response.json(answer('2026-12-22', '1.4347')))).toEqual({ usdCad: 1.4347, date: '2026-12-22' });
  await expect(fetchRate('https://bank.example', async () => new Response('', { status: 503 }))).rejects.toThrow('503');
});

test.each([[{}], [{ observations: [] }], [answer('2026-12-22', '')], [answer('2026-12-22', '143.47')], [answer('yesterday', '1.4')]])('refuses %j', (json) => {
  expect(() => parseRate(json)).toThrow('makes no sense');
});

test('the last good rate survives a restart, and is not used once it is too old', () => {
  const db = openDb(':memory:');
  let now = at('2026-12-22');
  const book = new RateBook(db, () => now);
  expect(book.current()).toBeNull();
  book.save({ usdCad: 1.4347, date: '2026-12-22' });
  book.save({ usdCad: 1.5, date: '2026-12-21' }); // an older one changes nothing
  expect(new RateBook(db, () => now).current()).toEqual({ usdCad: 1.4347, date: '2026-12-22' });
  now = at('2026-12-31');
  expect(book.current()).not.toBeNull();
  now = at('2027-01-02');
  expect(book.current()).toBeNull();
});

test('converts there and back', () => {
  const rate = { usdCad: 1.4347, date: '2026-12-22' };
  expect(Math.round(convertMills(1599, 'CA', 'US', rate))).toBe(4219);
  expect(Math.round(convertMills(2899, 'US', 'CA', rate))).toBe(1099);
  expect(convertMills(convertMills(1599, 'CA', 'US', rate), 'US', 'CA', rate)).toBeCloseTo(1599);
  expect(convertMills(1599, 'CA', 'CA', rate)).toBe(1599);
});
