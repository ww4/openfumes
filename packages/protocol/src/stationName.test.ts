import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildStationNameTemplate, cleanLink, cleanStationName, nameKey, parseStationName, type NameEvidence } from './index.js';

const key = generateSecretKey();
const input = { stationId: 'osm:node/123', lat: 38.5267, lon: -89.8419, name: "Casey's", evidence: { from: 'sign' } as NameEvidence, createdAt: 1796850000 };

test('round trip', () => {
  const event = finalizeEvent(buildStationNameTemplate(input), key);
  expect(event.kind).toBe(3664);
  expect(parseStationName(event)).toEqual({
    ok: true,
    value: { id: event.id, pubkey: getPublicKey(key), createdAt: 1796850000, stationId: 'osm:node/123', geohash: expect.stringMatching(/^.{6}$/), name: "Casey's", evidence: { from: 'sign' }, forOsm: false },
  });
});

test('a name can come from a receipt', () => {
  const event = finalizeEvent(buildStationNameTemplate({ ...input, evidence: { from: 'receipt' } }), key);
  expect(event.tags).toContainEqual(['evidence', 'receipt']);
  expect(parseStationName(event)).toMatchObject({ ok: true, value: { evidence: { from: 'receipt' } } });
});

test.each<[string, (t: EventTemplate) => void]>([
  ['a bad station id', (t) => { t.tags[0] = ['i', '123']; }],
  ['a missing area', (t) => { t.tags.splice(2, 1); }],
  ['no name', (t) => { t.tags.splice(3, 1); }],
  ['two names', (t) => { t.tags.push(['name', 'Shell']); }],
  ['a name that was not tidied', (t) => { t.tags[3] = ['name', ' Shell ']; }],
  ['a name that hides text', (t) => { t.tags[3] = ['name', 'Shell‮']; }],
  ['no evidence', (t) => { t.tags.splice(4, 1); }],
  ['evidence of another sort', (t) => { t.tags[4] = ['evidence', 'hearsay']; }],
  ['a link that is not secure', (t) => { t.tags[4] = ['evidence', 'link', 'http://example.com/']; }],
])('rejects %s', (_name, change) => {
  const tpl = buildStationNameTemplate(input);
  change(tpl);
  expect(parseStationName(finalizeEvent(tpl, key)).ok).toBe(false);
});

test.each([
  ['  Pit\n Stop  ', 'Pit Stop'], ['Shell ✅', 'Shell'], ['7-Eleven', '7-Eleven'], ['Señor Gas', 'Señor Gas'], ['A+ Mart', 'A+ Mart'], ['BP', 'BP'],
  ['', null], ['?!', null], ['x', null], ['Gas Station', null], ['gas', null], ['see https://spam.example', null], ['x'.repeat(61), null],
])('%j is tidied to %j', (text, expected) => {
  expect(cleanStationName(text)).toBe(expected);
});

test.each([
  ["Casey's", 'CASEYS'], ['Casey’s', 'Caseys Gas Station'], ['Quik Stop', 'QuikStop'], ['7-Eleven', '7 eleven'], ['Stop & Go', 'stop and go'], ['Café Fuel', 'cafe fuel'],
])('%s and %s are the same name', (a, b) => {
  expect(nameKey(a)).toBe(nameKey(b));
});

test.each([['Shell', 'Marathon'], ['Pilot', 'Pilot Express'], ['Union 76', 'Union 66']])('%s and %s are different names', (a, b) => {
  expect(nameKey(a)).not.toBe(nameKey(b));
});

test('a link as evidence makes the round trip', () => {
  const evidence = { from: 'link' as const, url: 'https://maps.app.goo.gl/abc123' };
  const parsed = parseStationName(finalizeEvent(buildStationNameTemplate({ ...input, evidence }), key));
  expect(parsed.ok && parsed.value.evidence).toEqual(evidence);
});

test.each([
  ['https://maps.app.goo.gl/abc123', 'https://maps.app.goo.gl/abc123'],
  ["Casey's\n100 Main St\nhttps://maps.app.goo.gl/abc123", 'https://maps.app.goo.gl/abc123'],
  ['https://EXAMPLE.com', 'https://example.com/'],
  ['http://example.com', null], ['javascript:alert(1)', null], ['example.com', null], ['', null],
  ['https://google.com@evil.example/', null], ['https://localhost/x', null], [`https://example.com/${'x'.repeat(500)}`, null],
])('%j gives the link %j', (text, expected) => {
  expect(cleanLink(text)).toBe(expected);
});

test('says whether the person agreed that OpenStreetMap gets the name', () => {
  expect(parseStationName(finalizeEvent(buildStationNameTemplate({ ...input, forOsm: true }), key))).toMatchObject({ ok: true, value: { forOsm: true } });
});
