import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { byArea, changeXml, makeOsm, OsmError, propose, proposeNew } from './beta/osm.mjs';

const fact = (facility, has, over = {}) => ({ stationId: 'osm:node/1', facility, has, people: 2, forOsm: 2, lat: 38, lon: -85, ...over });
const named = (over = {}) => ({ stationId: 'osm:way/2', name: 'Corner Fuel & Deli', people: 2, seen: 1, forOsm: 2, lat: 38, lon: -85, ...over });
const node = (tags = {}) => ({ type: 'node', id: 1, version: 3, lat: 38, lon: -85, tags: { amenity: 'fuel', ...tags } });
const way = (tags = {}) => ({ type: 'way', id: 2, version: 7, nodes: [10, 11, 10], tags: { amenity: 'fuel', ...tags } });
const offer = ({ names = [], facilities = [], tags = {}, decided = new Map() }) =>
  propose({ names, facilities, decided, elements: new Map([['osm:node/1', node(tags)], ['osm:way/2', way(tags)]]) }).map((c) => c.id);

test('offers what is new or different, and nothing that is there already', () => {
  assert.deepEqual(offer({ facilities: [fact('trucks', true), fact('def', true), fact('showers', false)] }), ['osm:node/1 hgv=yes', 'osm:node/1 fuel:adblue=yes', 'osm:node/1 shower=no']);
  assert.deepEqual(offer({ facilities: [fact('trucks', true), fact('def', true), fact('toilets', true), fact('store', true)], tags: { hgv: 'designated', 'fuel:DEF': 'yes', toilets: 'customers', shop: 'kiosk' } }), []);
  assert.deepEqual(offer({ facilities: [fact('trucks', true)], tags: { hgv: 'no' } }), ['osm:node/1 hgv=yes']);
});

test('leaves out what OpenStreetMap has no way to say', () => {
  assert.deepEqual(offer({ facilities: [fact('payAtPump', true), fact('open24', false), fact('store', false)] }), []);
});

test('only what two people agreed to give, and a name that someone saw', () => {
  assert.deepEqual(offer({ facilities: [fact('atm', true, { people: 3, forOsm: 1 })], names: [named({ forOsm: 1 }), named({ seen: 0 })] }), []);
  assert.deepEqual(offer({ names: [named()] }), ['osm:way/2 name=Corner Fuel & Deli']);
  assert.deepEqual(offer({ names: [named()], tags: { brand: 'Shell' } }), []);
});

test('does not offer again what was decided on, or a station that is gone', () => {
  assert.deepEqual(offer({ facilities: [fact('atm', true)], decided: new Map([['osm:node/1 atm=yes', {}]]) }), []);
  assert.deepEqual(offer({ facilities: [fact('atm', true, { stationId: 'osm:node/9' })] }), []);
});

test('keeps everything an element has, and escapes what people typed', () => {
  const xml = changeXml(5, [way({ name: '<A> & "B"' }), node(), { type: 'relation', id: 3, version: 1, members: [{ type: 'way', ref: 2, role: 'outer' }], tags: {} }]);
  assert.ok(xml.includes('<way id="2" version="7" changeset="5"><nd ref="10"/><nd ref="11"/><nd ref="10"/><tag k="amenity" v="fuel"/><tag k="name" v="&#60;A&#62; &#38; &#34;B&#34;"/></way>'), xml);
  assert.ok(xml.includes('<node id="1" version="3" changeset="5" lat="38" lon="-85">'), xml);
  assert.ok(xml.includes('<member type="way" ref="2" role="outer"/>'), xml);
});

test('places far apart are sent apart', () => {
  assert.deepEqual(byArea([{ lat: 38, lon: -85 }, { lat: 38.1, lon: -84.9 }, { lat: 47, lon: -120 }]).map((a) => a.length), [2, 1]);
});

/** A stand-in for the scorer and for OpenStreetMap */
function world() {
  const state = { facilities: [fact('atm', true), fact('def', true), fact('air', true, { stationId: 'osm:way/2' })], names: [], overruled: [], elements: { node: [node()], way: [way()], relation: [] }, calls: [], refuse: false };
  const fetch = async (url, { method = 'GET', body, headers = {} } = {}) => {
    if (url.startsWith('http://scorer')) return Response.json(url.endsWith('names') ? state.names : url.endsWith('overruled') ? state.overruled : state.facilities);
    const path = url.slice('https://osm/api/0.6/'.length);
    if (method === 'GET') return Response.json({ elements: state.elements[path.split('s.json')[0]] });
    state.calls.push([method, path, body, headers.authorization]);
    if (path.endsWith('/upload') && state.refuse) return new Response('Version mismatch: Provided 3, server had: 4', { status: 409 });
    return new Response(path === 'changeset/create' ? '77' : '');
  };
  const file = join(mkdtempSync(join(tmpdir(), 'openfumes-osm-')), 'osm.jsonl');
  return { state, osm: makeOsm({ token: 'secret', scorer: 'http://scorer', file, about: 'https://example.org', api: 'https://osm', fetch }) };
}

test('sends only what was approved, in one changeset, and remembers it', async () => {
  const { state, osm } = world();
  const { changes } = await osm.overview();
  assert.equal(changes.length, 3);
  assert.equal(await osm.send(['osm:node/1 atm=yes', 'osm:node/1 fuel:adblue=yes'], 'owner@example.com'), 2);
  assert.deepEqual(state.calls.map(([method, path]) => `${method} ${path}`), ['PUT changeset/create', 'POST changeset/77/upload', 'PUT changeset/77/close']);
  assert.ok(state.calls.every((c) => c[3] === 'Bearer secret'));
  assert.ok(state.calls[0][2].includes('v="survey"') && state.calls[0][2].includes('#openfumes'));
  const upload = state.calls[1][2];
  assert.equal(upload.match(/<node /g).length, 1);
  assert.ok(upload.includes('<tag k="atm" v="yes"/><tag k="fuel:adblue" v="yes"/>') && !upload.includes('compressed_air'), upload);
  const after = await osm.overview();
  assert.deepEqual(after.changes.map((c) => c.id), ['osm:way/2 compressed_air=yes']);
  assert.deepEqual(after.sent.map((h) => h.changeset), [77, 77]);
});

test('sends nothing that changed since it was looked at', async () => {
  const { state, osm } = world();
  state.elements.node = [node({ atm: 'yes' })];
  await assert.rejects(osm.send(['osm:node/1 atm=yes'], 'owner@example.com'), OsmError);
  assert.deepEqual(state.calls, []);
});

test('a refusal is passed on, the changeset is closed, and the change is still offered', async () => {
  const { state, osm } = world();
  state.refuse = true;
  await assert.rejects(osm.send(['osm:node/1 atm=yes'], 'owner@example.com'), /Version mismatch/);
  assert.equal(state.calls.at(-1)[1], 'changeset/77/close');
  assert.equal((await osm.overview()).changes.length, 3);
});

test('what is declined stays away until it is wanted again', async () => {
  const { osm } = world();
  osm.decide(['osm:node/1 atm=yes'], 'declined', 'owner@example.com');
  assert.deepEqual((await osm.overview()).declined.map((h) => h.id), ['osm:node/1 atm=yes']);
  osm.decide(['osm:node/1 atm=yes'], 'reopened', 'owner@example.com');
  assert.equal((await osm.overview()).changes.length, 3);
});

test('lists where a mapper changed what drivers said', async () => {
  const { state, osm } = world();
  state.overruled = [{ stationId: 'osm:node/1', facility: 'showers', drivers: true, osm: null, driversAt: 1, osmAt: 2, lat: 38, lon: -85 }];
  assert.deepEqual((await osm.overview()).overruled, state.overruled);
});

test('a new truck stop that drivers confirmed is listed for a person to add by hand, never as a change to send', () => {
  const confirmed = fact('trucks', true, { stationId: 'atp:loves_us/382', name: "Love's Travel Stop", chain: "Love's", address: '1 Main St, Georgetown', url: 'https://www.loves.com/382' });
  assert.deepEqual(proposeNew({ facilities: [confirmed], decided: new Map() }), [{
    id: 'atp:loves_us/382 new', stationId: 'atp:loves_us/382', station: "Love's Travel Stop", chain: "Love's", address: '1 Main St, Georgetown', url: 'https://www.loves.com/382', lat: 38, lon: -85, people: 2,
  }]);
  assert.deepEqual(proposeNew({ facilities: [{ ...confirmed, forOsm: 1 }], decided: new Map() }), []);
  assert.deepEqual(proposeNew({ facilities: [{ ...confirmed, has: false }], decided: new Map() }), []);
  assert.deepEqual(proposeNew({ facilities: [confirmed], decided: new Map([['atp:loves_us/382 new', {}]]) }), []);
  assert.deepEqual(proposeNew({ facilities: [fact('trucks', true)], decided: new Map() }), []);
  assert.deepEqual(propose({ names: [], facilities: [confirmed], elements: new Map(), decided: new Map() }), []);
});

test('the admin page lists new truck stops apart, cannot send them, and remembers one added by hand', async () => {
  const { state, osm } = world();
  state.facilities.push(fact('trucks', true, { stationId: 'atp:loves_us/382', name: "Love's Travel Stop", chain: "Love's" }));
  const { changes, newStops } = await osm.overview();
  assert.deepEqual(newStops.map((n) => n.id), ['atp:loves_us/382 new']);
  assert.ok(!changes.some((c) => c.stationId.startsWith('atp:')));
  await assert.rejects(osm.send(['atp:loves_us/382 new'], 'owner@example.com'), OsmError);
  osm.decide(['atp:loves_us/382 new'], 'added', 'owner@example.com');
  const after = await osm.overview();
  assert.deepEqual(after.newStops, []);
  assert.deepEqual(after.sent.map((h) => [h.id, h.outcome]), [['atp:loves_us/382 new', 'added']]);
  assert.ok(!state.calls.some(([method]) => method !== 'GET'));
});

test('nothing Canadian is offered, listed or sent, even if the scorer should give it', async () => {
  const canadian = { country: 'CA', lat: 45.4, lon: -75.7 };
  assert.deepEqual(offer({ facilities: [fact('atm', true, canadian)], names: [named(canadian)] }), []);
  assert.deepEqual(proposeNew({ facilities: [fact('trucks', true, { ...canadian, stationId: 'atp:pilot_ca/1' })], decided: new Map() }), []);
  const { state, osm } = world();
  state.facilities = [fact('atm', true, canadian)];
  state.overruled = [{ stationId: 'osm:node/1', facility: 'showers', ...canadian }];
  const { changes, newStops, overruled } = await osm.overview();
  assert.deepEqual([changes, newStops, overruled], [[], [], []]);
  await assert.rejects(osm.send(['osm:node/1 atm=yes'], 'owner@example.com'), OsmError);
  assert.ok(!state.calls.some(([method]) => method !== 'GET'));
});
