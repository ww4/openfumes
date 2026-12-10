import { readFileSync } from 'node:fs';
import { openDb } from './db.js';
import { fetchReferences, loadSeed, makeReferenceLookup, parseEiaResponse, saveReferences, type Reference } from './reference.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/eia-response.json', import.meta.url), 'utf8'));
const DAY = 86_400;
const row = (validFrom: number, mills: number): Reference => ({ region: 'PADD2', fuel: 'regular', validFrom, mills });

describe('lookup', () => {
  const db = openDb(':memory:');
  saveReferences(db, [row(100, 3000), row(200, 3100)], 0);
  const lookup = makeReferenceLookup(db);
  test.each([
    [50, null],
    [100, 3000],
    [150, 3000],
    [200, 3100],
    [9999, 3100],
  ])('at %i', (at, mills) => expect(lookup('PADD2', 'regular', at)).toBe(mills));
  test('other regions and fuels have none', () => {
    expect(lookup('PADD3', 'regular', 150)).toBeNull();
    expect(lookup('PADD2', 'diesel', 150)).toBeNull();
  });
});

describe('saving never changes a price that was already in effect, so a replay sees what live scoring saw', () => {
  const setup = () => {
    const db = openDb(':memory:');
    saveReferences(db, [row(100, 3000)], 0);
    return { db, lookup: makeReferenceLookup(db) };
  };

  test('a revised figure for the same week is ignored', () => {
    const { db, lookup } = setup();
    saveReferences(db, [row(100, 9000)], 50);
    expect(lookup('PADD2', 'regular', 100)).toBe(3000);
  });

  test('a week fetched late takes effect when it is fetched, once', () => {
    const { db, lookup } = setup();
    saveReferences(db, [row(200, 3100), row(300, 3200)], 1000);
    saveReferences(db, [row(200, 3100), row(300, 3200)], 2000);
    expect([999, 1000].map((at) => lookup('PADD2', 'regular', at))).toEqual([3000, 3200]);
    expect(db.prepare('SELECT count(*) FROM reference').pluck().get()).toBe(2);
  });

  test('a week still to come waits for its date', () => {
    const { db, lookup } = setup();
    saveReferences(db, [row(100, 3000), row(5000, 3300)], 1000);
    expect([4999, 5000].map((at) => lookup('PADD2', 'regular', at))).toEqual([3000, 3300]);
  });
});

describe('EIA', () => {
  test('the saved response has every fuel in every region for both weeks', () => {
    const refs = parseEiaResponse(fixture);
    expect(refs).toHaveLength(7 * 4 * 2);
    expect(new Set(refs.map((r) => `${r.region} ${r.fuel}`)).size).toBe(28);
    for (const { mills } of refs) expect(mills).toSatisfy((m: number) => m > 1000 && m < 9990);
    // Dated Monday 2026-12-07, in effect three days later.
    expect(refs).toContainEqual({
      region: 'PADD2', fuel: 'regular', mills: 3166, validFrom: Date.UTC(2026, 11, 7) / 1000 + 3 * DAY,
    });
  });

  test('skips missing values and unknown series, and refuses an error body', () => {
    const [good] = fixture.response.data;
    expect(parseEiaResponse({ response: { data: [good, { ...good, value: null }, { ...good, product: 'EPM0' }] } })).toHaveLength(1);
    expect(() => parseEiaResponse({ error: 'API_KEY_INVALID' })).toThrow();
  });

  test('asks for the two newest weeks', async () => {
    const urls: URL[] = [];
    const refs = await fetchReferences('https://eia.example/v2', 'KEY', async (url) => {
      urls.push(new URL(String(url)));
      return Response.json(fixture);
    });
    expect(refs).toHaveLength(56);
    expect(urls[0]?.pathname).toBe('/v2/petroleum/pri/gnd/data/');
    expect(urls[0]?.searchParams.get('length')).toBe('56');
    expect(urls[0]?.searchParams.getAll('facets[duoarea][]')).toHaveLength(7);
  });

  test('an HTTP error does not reveal the key', async () => {
    const failing = fetchReferences('https://eia.example/v2', 'SECRET', async () => new Response('', { status: 403 }));
    await expect(failing).rejects.toThrow(/^(?!.*SECRET).*403/);
  });
});

test('the seed covers every region and fuel', () => {
  expect(new Set(loadSeed().map((r) => `${r.region} ${r.fuel}`)).size).toBe(28);
});
