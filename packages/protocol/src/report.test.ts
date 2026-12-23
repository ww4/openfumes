import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildReportTemplate, isStationId, parseReport, type PriceLine } from './index.js';

const sk = generateSecretKey();
const prices: PriceLine[] = [
  { fuel: 'regular', mills: 2899, payment: 'credit' },
  { fuel: 'diesel', mills: 3459, payment: 'cash' },
];
const template = () =>
  buildReportTemplate({
    stationId: 'osm:node/123',
    lat: 38.5267,
    lon: -89.8419,
    observedAt: 1796850000,
    createdAt: 1796850060,
    prices,
  });

test('builds the tags the spec describes', () => {
  const tpl = template();
  expect(tpl.kind).toBe(3660);
  expect(tpl.content).toBe('');
  expect(tpl.created_at).toBe(1796850060);
  expect(tpl.tags).toEqual([
    ['i', 'osm:node:123'], ['k', 'osm'],
    ['g', expect.stringMatching(/^[0-9b-hjkmnp-z]{6}$/)],
    ['observed_at', '1796850000'],
    ['price', 'regular', '2.899'],
    ['price', 'diesel', '3.459', 'cash'],
    ['currency', 'USD'],
    ['unit', 'gal'],
    ['evidence', 'none'],
    ['client', 'openfumes'],
    ['t', 'openfumes'],
  ]);
});

test('says in words what it reports, when the station has a name', () => {
  const tpl = buildReportTemplate({ stationId: 'osm:node/123', lat: 38.5, lon: -89.8, observedAt: 1, createdAt: 1, prices, stationName: 'Corner Market' });
  expect(tpl.tags.at(-1)).toEqual(['alt', 'Fuel prices at Corner Market: Regular $2.89⁹, Diesel $3.45⁹ cash']);
});

test('parses what it builds', () => {
  const event = finalizeEvent(template(), sk);
  expect(parseReport(event)).toEqual({
    ok: true,
    value: {
      id: event.id,
      pubkey: getPublicKey(sk),
      createdAt: 1796850060,
      stationId: 'osm:node/123',
      geohash: event.tags.find((t) => t[0] === 'g')?.[1],
      observedAt: 1796850000,
      currency: 'USD',
      unit: 'gal',
      prices,
    },
  });
});

test('says which prices came from a receipt and which from a photo, and what the pump showed', () => {
  const lines: PriceLine[] = [
    { fuel: 'regular', mills: 3099, payment: 'credit', evidence: 'receipt', pumpMills: 3899 },
    { fuel: 'midgrade', mills: 4299, payment: 'credit', evidence: 'photo' },
    { fuel: 'premium', mills: 5099, payment: 'credit', evidence: 'photo' },
    { fuel: 'diesel', mills: 3999, payment: 'credit' },
    { fuel: 'e85', mills: 2599, payment: 'cash', evidence: 'sign' },
  ];
  const tpl = buildReportTemplate({ stationId: 'osm:node/123', lat: 38.5, lon: -89.8, observedAt: 1, createdAt: 1, prices: lines });
  expect(tpl.tags.filter((t) => t[0] === 'evidence' || t[0] === 'pump')).toEqual([
    ['evidence', 'receipt', 'regular'],
    ['evidence', 'photo', 'midgrade', 'premium'],
    ['evidence', 'sign', 'e85'],
    ['pump', 'regular', '3.899'],
  ]);
  expect(parseReport(finalizeEvent(tpl, sk))).toMatchObject({ ok: true, value: { prices: lines } });
});

test('the same fuel may have a cash and a credit price', () => {
  const tpl = template();
  tpl.tags.push(['price', 'regular', '2.799', 'cash']);
  expect(parseReport(finalizeEvent(tpl, sk)).ok).toBe(true);
});

test.each(['def', 'e85', 'unl88'])('%s is a fuel', (fuel) => {
  const tpl = template();
  tpl.tags.push(['price', fuel, '2.499']);
  expect(parseReport(finalizeEvent(tpl, sk)).ok).toBe(true);
});

test('unknown tags are ignored', () => {
  const tpl = template();
  tpl.tags.push(['something-new', 'x']);
  expect(parseReport(finalizeEvent(tpl, sk)).ok).toBe(true);
});

const without = (name: string) => (t: EventTemplate) => {
  t.tags = t.tags.filter((tag) => tag[0] !== name);
};
const replace = (name: string, ...values: string[]) => (t: EventTemplate) => {
  without(name)(t);
  t.tags.push([name, ...values]);
};

test.each<[string, (t: EventTemplate) => void]>([
  ['wrong kind', (t) => { t.kind = 1; }],
  ['missing station', without('i')],
  ['bad station id', replace('i', 'foo:1')],
  ['a station id the way the app writes it', replace('i', 'osm:node/123')],
  ['missing geohash', without('g')],
  ['bad geohash', replace('g', 'dngy5a')],
  ['a geohash that is too long', replace('g', 'dngy5kx')],
  ['only a shorter geohash', (t) => { t.tags = t.tags.map((tag) => (tag[0] === 'g' ? ['g', tag[1]!.slice(0, 4)] : tag)); }],
  ['a shorter geohash of somewhere else', (t) => { t.tags.push(['g', 'zzz']); }],
  ['two six-character geohashes', (t) => { t.tags.push(['g', 'dngy5k']); }],
  ['missing observed_at', without('observed_at')],
  ['bad observed_at', replace('observed_at', '12.5')],
  ['no price', without('price')],
  ['unknown fuel', replace('price', 'jet_a', '2.899')],
  ['bad amount', replace('price', 'regular', '2.8999')],
  ['unknown payment', replace('price', 'regular', '2.899', 'cheque')],
  ['wrong currency', replace('currency', 'CAD')],
  ['wrong unit', replace('unit', 'l')],
  ['evidence for no fuel', replace('evidence', 'photo')],
  ['reserved evidence', replace('evidence', 'station', 'regular')],
  ['evidence for a fuel without a price', replace('evidence', 'photo', 'premium')],
  ['two kinds of evidence for one fuel', (t) => { replace('evidence', 'photo', 'regular')(t); t.tags.push(['evidence', 'receipt', 'regular']); }],
  ['a pump price without a receipt', (t) => { t.tags.push(['pump', 'regular', '3.899']); }],
  ['a bad pump price', (t) => { replace('evidence', 'receipt', 'regular')(t); t.tags.push(['pump', 'regular', 'x']); }],
  ['missing evidence', without('evidence')],
  ['same fuel and payment twice', (t) => { t.tags.push(['price', 'regular', '2.999']); }],
  ['two station tags', (t) => { t.tags.push(['i', 'osm:node:456']); }],
])('rejects a report with %s', (_name, change) => {
  const tpl = template();
  change(tpl);
  expect(parseReport(finalizeEvent(tpl, sk))).toEqual({ ok: false, error: expect.any(String) });
});

test('rejects a bad signature', () => {
  // A JSON round trip, as from a relay: nostr-tools caches verification on the object it signed.
  const event = JSON.parse(JSON.stringify(finalizeEvent(template(), sk)));
  expect(parseReport(event).ok).toBe(true);
  const tampered = JSON.parse(JSON.stringify(event));
  tampered.tags[0][1] = 'osm:node/999';
  expect(parseReport(tampered)).toEqual({ ok: false, error: 'bad signature' });
});

test.each([
  ['osm:node/1', true],
  ['osm:way/12', true],
  ['osm:relation/123', true],
  ['osm:area/1', false],
  ['osm:node/', false],
  ['osm:node/0', false],
  ['osm:node/01', false],
  ['osm:node/1x', false],
  ['foo:1', false],
])('isStationId(%j) is %j', (id, expected) => {
  expect(isStationId(id)).toBe(expected);
});

test('shorter geohashes may go with the full one, for asking relays about a larger area', () => {
  const tpl = template();
  const g = tpl.tags.find((t) => t[0] === 'g')![1]!;
  tpl.tags.push(['g', g.slice(0, 4)], ['g', g.slice(0, 5)]);
  const parsed = parseReport(finalizeEvent(tpl, sk));
  expect(parsed.ok && parsed.value.geohash).toBe(g);
});
