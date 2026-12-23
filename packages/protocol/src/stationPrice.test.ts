import { finalizeEvent, generateSecretKey, type EventTemplate } from 'nostr-tools/pure';
import { buildStationPriceTemplate, parseStationPrice, type StationState } from './index.js';

const sk = generateSecretKey();
const id1 = 'a'.repeat(64);
const id2 = 'b'.repeat(64);
const state: StationState = {
  stationId: 'osm:way/123',
  geohash: 'dngy5k',
  currency: 'USD',
  unit: 'gal',
  prices: [
    { fuel: 'regular', payment: 'credit', mills: 2899, observedAt: 1796850000, createdAt: 1796850060, reportId: id1, reporter: 'c'.repeat(64), status: 'confirmed' },
    { fuel: 'diesel', payment: 'cash', mills: 3459, observedAt: 1796840000, createdAt: 1796840060, reportId: id2, reporter: 'd'.repeat(64), status: 'reported' },
  ],
  pumps: [],
};
const build = () => buildStationPriceTemplate(state, 1796850100, 'v1');

test('builds the tags the spec describes', () => {
  expect(build()).toEqual({
    kind: 33660,
    created_at: 1796850100,
    content: '',
    tags: [
      ['d', 'osm:way:123'],
      ['i', 'osm:way:123'],
      ['k', 'osm'],
      ['g', 'dngy5k'],
      ['price', 'regular', '2.899', 'credit', 'confirmed', '1796850000', id1],
      ['price', 'diesel', '3.459', 'cash', 'reported', '1796840000', id2],
      ['currency', 'USD'],
      ['unit', 'gal'],
      ['rules', 'v1'],
    ],
  });
});

test('round trip drops the fields the event does not carry', () => {
  expect(parseStationPrice(finalizeEvent(build(), sk))).toEqual({
    ok: true,
    value: {
      ...state,
      prices: state.prices.map((p) => ({ ...p, reporter: '', createdAt: 1796850100 })),
    },
  });
});

test('carries what a price was read from, and pumps that charge something else', () => {
  const full: StationState = {
    ...state,
    prices: state.prices.map((p) => ({ ...p, reporter: '', createdAt: 1796850100, evidence: 'receipt' })),
    pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: 1796850000, people: 2 }],
  };
  const tpl = buildStationPriceTemplate(full, 1796850100, 'v1');
  expect(tpl.tags).toContainEqual(['pump', 'regular', '3.899', 'credit', '3.099', '1796850000', '2']);
  expect(parseStationPrice(finalizeEvent(tpl, sk))).toEqual({ ok: true, value: full });
});

test.each<[string, (t: EventTemplate) => void]>([
  ['wrong kind', (t) => { t.kind = 33661; }],
  ['bad station id', (t) => { t.tags[0] = ['d', 'x']; }],
  ['unknown status', (t) => { t.tags[4]![4] = 'guessed'; }],
  ['unknown payment', (t) => { t.tags[4]![3] = ''; }],
  ['bad report id', (t) => { t.tags[4]![6] = 'abc'; }],
  ['missing rules', (t) => { t.tags.pop(); }],
])('rejects %s', (_name, change) => {
  const tpl = build();
  change(tpl);
  expect(parseStationPrice(finalizeEvent(tpl, sk)).ok).toBe(false);
});
