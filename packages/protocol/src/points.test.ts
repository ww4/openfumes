import { finalizeEvent, generateSecretKey, type EventTemplate } from 'nostr-tools/pure';
import { buildPointsTemplate, parsePoints, type PointsAward } from './index.js';

const sk = generateSecretKey();
const award: PointsAward = {
  pubkey: 'a'.repeat(64),
  reportId: 'b'.repeat(64),
  stationId: 'osm:node/123',
  fuel: 'regular',
  payment: 'credit',
  points: 20,
  reason: 'price_change',
};
const build = () => buildPointsTemplate(award, 1796850100, 'v1');

test('builds the tags the spec describes', () => {
  expect(build()).toEqual({
    kind: 3661,
    created_at: 1796850100,
    content: '',
    tags: [
      ['p', award.pubkey],
      ['e', award.reportId],
      ['i', 'osm:node:123'], ['k', 'osm'],
      ['fuel', 'regular'],
      ['points', '20'],
      ['reason', 'price_change'],
      ['rules', 'v1'],
    ],
  });
});

test.each(['price_change', 'confirmation', 'confirmed_bonus'] as const)('round trip for %s', (reason) => {
  const a = { ...award, reason };
  expect(parsePoints(finalizeEvent(buildPointsTemplate(a, 1, 'v1'), sk))).toEqual({ ok: true, value: a });
});

test('an award for naming a station has no fuel', () => {
  const named = { pubkey: award.pubkey, reportId: award.reportId, stationId: award.stationId, points: 15, reason: 'station_name' as const };
  const event = finalizeEvent(buildPointsTemplate(named, 1, 'v1'), sk);
  expect(event.tags.map((t) => t[0])).toEqual(['p', 'e', 'i', 'k', 'points', 'reason', 'rules']);
  expect(parsePoints(event)).toEqual({ ok: true, value: named });
});

test('an award for a charging price names the charger and the speed', () => {
  const charged = { pubkey: award.pubkey, reportId: award.reportId, chargerId: 'afdc:7', speed: 'fast' as const, points: 30, reason: 'price_change' as const };
  const event = finalizeEvent(buildPointsTemplate(charged, 1, 'v1'), sk);
  expect(event.tags.map((t) => t[0])).toEqual(['p', 'e', 'i', 'k', 'speed', 'points', 'reason', 'rules']);
  expect(parsePoints(event)).toEqual({ ok: true, value: charged });
});

test('a cash award says so, which keeps it apart from a credit award for the same report', () => {
  const cash = { ...award, payment: 'cash' as const };
  const event = finalizeEvent(buildPointsTemplate(cash, 1796850100, 'v1'), sk);
  expect(event.tags).toContainEqual(['payment', 'cash']);
  expect(event.id).not.toBe(finalizeEvent(build(), sk).id);
  expect(parsePoints(event)).toEqual({ ok: true, value: cash });
});

test.each<[string, (t: EventTemplate) => void]>([
  ['wrong kind', (t) => { t.kind = 3660; }],
  ['bad pubkey', (t) => { t.tags[0] = ['p', 'abc']; }],
  ['unknown fuel', (t) => { t.tags[3] = ['fuel', 'kerosene']; }],
  ['negative points', (t) => { t.tags[4] = ['points', '-5']; }],
  ['unknown reason', (t) => { t.tags[5] = ['reason', 'gift']; }],
  ['unknown payment', (t) => { t.tags.push(['payment', 'cheque']); }],
  ['missing rules', (t) => { t.tags.pop(); }],
])('rejects %s', (_name, change) => {
  const tpl = build();
  change(tpl);
  expect(parsePoints(finalizeEvent(tpl, sk)).ok).toBe(false);
});
