import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildPledgeTemplate, parseDeletion, parsePledge } from './index.js';

const sk = generateSecretKey();
const input = {
  stationId: 'osm:node/123', lat: 38.5267, lon: -89.8419, scorer: 'f'.repeat(64), fuel: 'diesel' as const, sats: 500,
  expiresAt: 1797454800, createdAt: 1796850000, note: 'Heading this way Friday',
};

test('builds the tags the spec describes', () => {
  expect(buildPledgeTemplate(input)).toEqual({
    kind: 3662, created_at: 1796850000, content: 'Heading this way Friday',
    tags: [
      ['i', 'osm:node:123'], ['k', 'osm'],
      ['g', expect.stringMatching(/^[0-9b-hjkmnp-z]{6}$/)],
      ['p', 'f'.repeat(64), '', 'scorer'],
      ['fuel', 'diesel'],
      ['amount', '500'],
      ['expires_at', '1797454800'],
      ['t', 'openfumes'],
    ],
  });
});

test('says in words what it offers, when the station has a name', () => {
  const alt = (fuel: 'diesel' | null) => buildPledgeTemplate({ ...input, fuel, stationName: 'Corner Market' }).tags.at(-1);
  expect(alt('diesel')).toEqual(['alt', '500 sats for the first diesel price at Corner Market']);
  expect(alt(null)).toEqual(['alt', '500 sats for the first fuel price at Corner Market']);
});

test('parses what it builds, with and without a fuel', () => {
  const event = finalizeEvent(buildPledgeTemplate(input), sk);
  expect(parsePledge(event)).toEqual({
    ok: true,
    value: {
      id: event.id, pubkey: getPublicKey(sk), createdAt: 1796850000, stationId: 'osm:node/123',
      geohash: expect.any(String), scorer: 'f'.repeat(64), fuel: 'diesel', sats: 500, expiresAt: 1797454800, note: 'Heading this way Friday',
    },
  });
  const any = buildPledgeTemplate({ ...input, fuel: null, note: undefined });
  expect(any.tags.some((t) => t[0] === 'fuel')).toBe(false);
  expect(parsePledge(finalizeEvent(any, sk))).toMatchObject({ ok: true, value: { fuel: null, note: '' } });
});

const replace = (name: string, ...values: string[]) => (t: EventTemplate) => {
  t.tags = t.tags.filter((tag) => tag[0] !== name);
  if (values.length > 0) t.tags.push([name, ...values]);
};
test.each<[string, (t: EventTemplate) => void]>([
  ['wrong kind', (t) => { t.kind = 3660; }],
  ['bad station id', replace('i', 'foo:1')],
  ['unknown fuel', replace('fuel', 'jet_a')],
  ['no sats', replace('amount', '0')],
  ['part of a sat', replace('amount', '12.5')],
  ['an amount that is not a number', replace('amount', 'abc')],
  ['no scorer', replace('p')],
  ['a scorer that is not a key', replace('p', 'openfumes')],
  ['two scorers', (t) => { t.tags.push(['p', 'e'.repeat(64), '', 'scorer']); }],
  ['no expiry', replace('expires_at')],
])('rejects %s', (_name, change) => {
  const tpl = buildPledgeTemplate(input);
  change(tpl);
  expect(parsePledge(finalizeEvent(tpl, sk)).ok).toBe(false);
});

test('rejects a bad signature', () => {
  const event = JSON.parse(JSON.stringify(finalizeEvent(buildPledgeTemplate(input), sk)));
  event.tags.find((t: string[]) => t[0] === 'amount')[1] = '50000';
  expect(parsePledge(event)).toEqual({ ok: false, error: 'bad signature' });
});

test('a deletion lists the events it names', () => {
  const ids = ['a'.repeat(64), 'b'.repeat(64)];
  const event = finalizeEvent({ kind: 5, created_at: 1, content: '', tags: [['e', ids[0]!], ['k', '3662'], ['e', ids[1]!], ['e', 'junk']] }, sk);
  expect(parseDeletion(event)).toEqual({ ok: true, value: { pubkey: getPublicKey(sk), ids } });
});

test('a pledge for settling whether semis can fill up carries a for tag and no fuel', () => {
  const template = buildPledgeTemplate({ ...input, fuel: null, facility: 'trucks', stationName: 'Corner Market' });
  expect(template.tags).toContainEqual(['for', 'trucks']);
  expect(template.tags.some((t) => t[0] === 'fuel')).toBe(false);
  expect(template.tags.at(-1)).toEqual(['alt', '500 sats for the driver who settles whether semi trucks can fill up at Corner Market']);
  expect(parsePledge(finalizeEvent(template, sk))).toMatchObject({ ok: true, value: { fuel: null, facility: 'trucks' } });
  expect(parsePledge(finalizeEvent(buildPledgeTemplate(input), sk))).toMatchObject({ ok: true, value: { fuel: 'diesel' } });
  expect('facility' in (parsePledge(finalizeEvent(buildPledgeTemplate(input), sk)) as { value: object }).value).toBe(false);
  expect(() => buildPledgeTemplate({ ...input, facility: 'trucks' })).toThrow();
});

test.each<[string, string[][]]>([
  ['an unknown thing to settle', [['for', 'showers']]],
  ['both a fuel and a thing to settle', [['fuel', 'diesel'], ['for', 'trucks']]],
])('rejects a pledge with %s', (_name, extra) => {
  const t = buildPledgeTemplate({ ...input, fuel: null });
  t.tags.push(...extra);
  expect(parsePledge(finalizeEvent(t, sk)).ok).toBe(false);
});
