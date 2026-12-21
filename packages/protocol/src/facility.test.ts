import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildFacilitiesTemplate, parseFacilities } from './index.js';

const key = generateSecretKey();
const template = buildFacilitiesTemplate({ stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, facilities: { def: false, trucks: true }, forOsm: true, createdAt: 1796850000 });
const parse = (t: EventTemplate) => parseFacilities(JSON.parse(JSON.stringify(finalizeEvent(t, key))));
const withTag = (...tag: string[]) => ({ ...template, tags: [...template.tags, tag] });

test('what was built can be read', () => {
  expect(template).toMatchObject({ kind: 3667, tags: expect.arrayContaining([['i', 'osm:node:1'], ['k', 'osm'], ['t', 'openfumes']]) });
  for (const stationId of ['osm:way/2', 'osm:relation/3']) {
    expect(parse(buildFacilitiesTemplate({ stationId, lat: 38.5, lon: -89.8, facilities: { atm: true }, forOsm: true, createdAt: 1796850000 }))).toMatchObject({ ok: true, value: { stationId } });
  }
  expect(parse(template)).toMatchObject({ ok: true, value: { pubkey: getPublicKey(key), stationId: 'osm:node/1', facilities: { trucks: true, def: false }, forOsm: true } });
  expect(parse({ ...template, tags: template.tags.filter((t) => t[0] !== 'contribute') })).toMatchObject({ ok: true, value: { forOsm: false } });
});

test("a truck stop that only a chain's store list has is named by its id there", () => {
  const t = buildFacilitiesTemplate({ stationId: 'atp:loves_us/382', lat: 38.5, lon: -89.8, facilities: { trucks: true }, forOsm: true, createdAt: 1796850000 });
  expect(t.tags).toEqual(expect.arrayContaining([['i', 'atp:loves_us:382'], ['k', 'atp']]));
  expect(parse(t)).toMatchObject({ ok: true, value: { stationId: 'atp:loves_us/382' } });
  expect(parse({ ...t, tags: [...t.tags.filter((x) => x[0] !== 'i'), ['i', 'atp:Loves Us:3 8']] }).ok).toBe(false);
  expect(parse({ ...t, tags: [...t.tags, ['i', 'osm:node:1']] }).ok).toBe(false);
});

test.each([
  ['an unknown facility', withTag('facility', 'helipad', 'yes')],
  ['an answer that is neither', withTag('facility', 'atm', 'maybe')],
  ['two answers on one thing', withTag('facility', 'def', 'yes')],
  ['no answers', { ...template, tags: template.tags.filter((t) => t[0] !== 'facility') }],
  ['no station', { ...template, tags: template.tags.filter((t) => t[0] !== 'i') }],
  ['two stations', withTag('i', 'osm:way:2')],
  ['the old tag for a station', { ...template, tags: [['station', 'osm:node/1'], ...template.tags.filter((t) => t[0] !== 'i')] }],
])('refuses %s', (_name, bad) => {
  expect(parse(bad).ok).toBe(false);
});
