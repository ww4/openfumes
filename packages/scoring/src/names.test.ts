import type { NameEvidence, NameReport } from '@openfumes/protocol';
import { applyMove, applyName, confirmedNames, emptyState, stationNaming, totals, type ScoringState } from './index.js';

const ID = 'osm:node/1';
let n = 0;
const SIGN: NameEvidence = { from: 'sign' };
const link = (page: string): NameEvidence => ({ from: 'link', url: `https://example.com/${page}` });
const says = (pubkey: string, name: string, evidence: NameEvidence = SIGN): NameReport => ({ id: `r${++n}`, pubkey, name, evidence, forOsm: false, createdAt: n, stationId: ID, geohash: 'dngy5k' });

function play(...reports: [string, string, NameEvidence?][]) {
  let state: ScoringState = emptyState();
  const awards = reports.flatMap(([pubkey, name, evidence]) => {
    const result = applyName(state, says(pubkey, name, evidence));
    state = result.state;
    return result.awards.map((a) => [a.pubkey, a.points, a.reason]);
  });
  return { state, awards, naming: stationNaming(state, ID) };
}

test('one person is not enough, and earns nothing yet', () => {
  const { state, awards, naming } = play(['a', 'Shell']);
  expect(naming).toEqual({ name: null, suggestions: [{ name: 'Shell', by: 'a', link: null }], links: [] });
  expect(awards).toEqual([]);
  expect(totals(state).get('a')).toEqual({ points: 0, accepted: 1 });
});

test('a second person makes it count, and both are rewarded', () => {
  const { state, awards, naming } = play(['a', "Casey's"], ['b', 'CASEYS']);
  expect(naming).toEqual({ name: "Casey's", suggestions: [], links: [] });
  expect(awards).toEqual([['a', 15, 'station_name'], ['b', 3, 'name_confirmation']]);
  expect(totals(state).get('a')).toEqual({ points: 15, accepted: 1 });
  expect(confirmedNames(state)).toEqual([{ stationId: ID, name: "Casey's", people: 2, seen: 2, forOsm: 0 }]);
});

test('the same person saying it twice is still one person', () => {
  const { state, awards, naming } = play(['a', 'Shell'], ['a', 'shell']);
  expect(naming).toEqual({ name: null, suggestions: [{ name: 'shell', by: 'a', link: null }], links: [] });
  expect(awards).toEqual([]);
  expect(totals(state).get('a')!.accepted).toBe(1);
});

test('people who disagree are all listed, newest first, and the first to be joined wins', () => {
  expect(play(['a', 'Shell'], ['b', 'Marathon']).naming.suggestions.map((s) => s.name)).toEqual(['Marathon', 'Shell']);
  const { naming, awards } = play(['a', 'Shell'], ['b', 'Marathon'], ['c', 'Marathon']);
  expect(naming.name).toBe('Marathon');
  expect(awards.map((a) => a[0])).toEqual(['b', 'c']);
});

test('a later name takes over only with more people, and pays nobody again', () => {
  const start: [string, string][] = [['a', 'Shell'], ['b', 'Shell'], ['c', 'BP'], ['d', 'BP']];
  expect(play(...start).naming.name).toBe('Shell');
  const { naming, awards } = play(...start, ['e', 'BP']);
  expect(naming.name).toBe('BP');
  expect(awards).toHaveLength(2);
});

test('someone who changes their mind takes their vote with them', () => {
  const { naming } = play(['a', 'Shell'], ['b', 'Shell'], ['c', 'BP'], ['b', 'BP']);
  expect(naming.name).toBe('BP');
});

test('the spelling most people use is shown', () => {
  expect(play(['a', 'PILOT'], ['b', 'Pilot'], ['c', 'Pilot']).naming.name).toBe('Pilot');
});

test('two keys of one person cannot agree with each other', () => {
  let { state } = play(['a', 'Shell']);
  state = applyMove(state, 'a', 'b')!;
  const result = applyName(state, says('b', 'Shell'));
  expect(result.awards).toEqual([]);
  expect(stationNaming(result.state, ID)).toEqual({ name: null, suggestions: [{ name: 'Shell', by: 'b', link: null }], links: [] });
  // The points still go to the key in use when someone else agrees.
  expect(applyName(state, says('c', 'Shell')).awards[0]).toMatchObject({ pubkey: 'b', points: 15 });
});

test('pages given as evidence are shown, and counted apart from people who saw the sign', () => {
  expect(play(['a', 'Shell', link('one')]).naming.suggestions[0]!.link).toBe('https://example.com/one');
  const { state, naming } = play(['a', 'Shell', link('one')], ['b', 'Shell', link('one')], ['c', 'Shell', link('two')], ['d', 'Shell'], ['e', 'BP', link('wrong')]);
  expect(naming.links).toEqual(['https://example.com/two', 'https://example.com/one']);
  expect(confirmedNames(state)).toEqual([{ stationId: ID, name: 'Shell', people: 4, seen: 1, forOsm: 0 }]);
});

test('someone who later sees the sign can say so', () => {
  const { state } = play(['a', 'Shell', link('one')], ['b', 'Shell', link('one')], ['a', 'Shell']);
  expect(confirmedNames(state)[0]).toMatchObject({ people: 2, seen: 1 });
});
