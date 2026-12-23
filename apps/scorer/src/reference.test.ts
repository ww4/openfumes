import { readFileSync } from 'node:fs';
import { openDb } from './db.js';
import { CANADIAN_REFERENCE_S, fetchOntario, fetchReferences, loadSeed, makeReferenceLookup, parseEiaResponse, parseOntarioCsv, saveReferences, type Reference } from './reference.js';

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

describe('Ontario', () => {
  const HEAD = "Date,Ottawa,Toronto West/Ouest,Ontario Average/Moyenne provinciale,Southern Average/Moyenne du sud de l'Ontario,Fuel Type,Type de carburant,,";
  const csv = [
    HEAD, '1990-01-03,55.9,49.1,50.3,49.5,Regular Unleaded Gasoline,Essence sans plomb,,',
    '2026-12-07,139.9,140.0,140.1,141.0,Regular Unleaded Gasoline,Essence sans plomb,,', '2026-12-14,140.9,141.0,142.1,143.4,Regular Unleaded Gasoline,Essence sans plomb,,',
    '2026-12-21,143.9,144.0,144.5,145.6,Regular Unleaded Gasoline,Essence sans plomb,,', '2026-12-21,199.9,200.1,200.0,199.8,Diesel,Diesel,,',
    '2026-12-21,0.0,0.0,0.0,0.0,Premium Gasoline,Essence super,,', '2026-12-21,99.9,99.9,94.2,92.3,Auto Propane,Propane automobile,,', ',,,,,,,', '',
  ].join('\r\n');
  const monday = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;

  test('takes the provincial average of the last weeks, per litre, and leaves out what has no price', () => {
    expect(parseOntarioCsv(csv)).toEqual([
      { region: 'CA-ON', fuel: 'regular', mills: 1445, validFrom: monday('2026-12-21') + 3 * DAY },
      { region: 'CA-ON', fuel: 'regular', mills: 1421, validFrom: monday('2026-12-14') + 3 * DAY },
      { region: 'CA-ON', fuel: 'diesel', mills: 2000, validFrom: monday('2026-12-21') + 3 * DAY },
    ]);
  });

  test('a file that changed shape, or an error page, changes nothing', async () => {
    expect(() => parseOntarioCsv('<html>')).toThrow('other columns');
    expect(() => parseOntarioCsv(HEAD)).toThrow('no prices');
    await expect(fetchOntario('https://ontario.example', async () => new Response('', { status: 500 }))).rejects.toThrow('500');
  });

  test('counts only in Ontario, and not once it is four weeks old, while an American one stays', () => {
    const db = openDb(':memory:');
    const old = { region: 'PADD2', fuel: 'regular', validFrom: 100, mills: 3000 } as const;
    saveReferences(db, [...parseOntarioCsv(csv), old], 0);
    const lookup = makeReferenceLookup(db);
    const from = monday('2026-12-21') + 3 * DAY;
    expect([lookup('CA-ON', 'regular', from), lookup('CA-QC', 'regular', from), lookup('CA-ON', 'premium', from)]).toEqual([1445, null, null]);
    expect([lookup('CA-ON', 'regular', from + CANADIAN_REFERENCE_S - 1), lookup('CA-ON', 'regular', from + CANADIAN_REFERENCE_S)]).toEqual([1445, null]);
    expect(lookup('PADD2', 'regular', from + 10 * CANADIAN_REFERENCE_S)).toBe(3000);
  });
});
