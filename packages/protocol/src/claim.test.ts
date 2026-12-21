import { finalizeEvent, generateSecretKey, type EventTemplate } from 'nostr-tools/pure';
import { buildClaimTemplate, parseClaim, type Claim } from './index.js';

const sk = generateSecretKey();
const claim: Claim = {
  pledgeId: 'a'.repeat(64), reportId: 'b'.repeat(64), pledger: 'c'.repeat(64), reporter: 'd'.repeat(64),
  stationId: 'osm:node/123', sats: 500,
};
const build = () => buildClaimTemplate(claim, 1796850000, 'v1');

test('builds the tags the spec describes', () => {
  expect(build()).toEqual({
    kind: 3663, created_at: 1796850000, content: '',
    tags: [
      ['e', claim.pledgeId, '', 'pledge'],
      ['e', claim.reportId, '', 'report'],
      ['p', claim.pledger, '', 'pledger'],
      ['p', claim.reporter, '', 'reporter'],
      ['i', 'osm:node:123'], ['k', 'osm'],
      ['amount', '500'],
      ['rules', 'v1'],
    ],
  });
});

test('parses what it builds, whatever the tag order', () => {
  const tpl = build();
  tpl.tags.reverse();
  const event = finalizeEvent(tpl, sk);
  expect(parseClaim(event)).toEqual({ ok: true, value: { ...claim, id: event.id, createdAt: 1796850000 } });
});

test.each<[string, (t: EventTemplate) => void]>([
  ['wrong kind', (t) => { t.kind = 3662; }],
  ['no pledge', (t) => { t.tags.shift(); }],
  ['an unmarked key', (t) => { t.tags[3] = ['p', claim.reporter]; }],
  ['a bad report id', (t) => { t.tags[1] = ['e', 'abc', '', 'report']; }],
  ['no sats', (t) => { t.tags[5] = ['amount', '0']; }],
])('rejects %s', (_name, change) => {
  const tpl = build();
  change(tpl);
  expect(parseClaim(finalizeEvent(tpl, sk)).ok).toBe(false);
});

test('a claim won by an answer says what it settled', () => {
  const settled: Claim = { ...claim, settled: { facility: 'trucks', has: false } };
  const tpl = buildClaimTemplate(settled, 1796850000, 'v2');
  expect(tpl.tags).toContainEqual(['for', 'trucks', 'no']);
  const event = finalizeEvent(tpl, sk);
  expect(parseClaim(event)).toEqual({ ok: true, value: { ...settled, id: event.id, createdAt: 1796850000 } });
  for (const bad of [['for', 'trucks', 'maybe'], ['for', 'showers', 'yes']]) {
    const t = buildClaimTemplate(claim, 1796850000, 'v2');
    t.tags.push(bad);
    expect(parseClaim(finalizeEvent(t, sk)).ok).toBe(false);
  }
});
