import type { Facilities } from '@openfumes/protocol';
import { applyFacilities, applyMove, confirmedFacilities, emptyState, stationFacilities, totals, type ScoringState } from './index.js';

const ID = 'osm:node/1';
let clock = 0;
beforeEach(() => { clock = 0; });
const says = (state: ScoringState, pubkey: string, facilities: Facilities, forOsm = true) =>
  applyFacilities(state, { id: pubkey, pubkey, createdAt: ++clock, stationId: ID, geohash: 'dngy5k', facilities, forOsm });
const play = (...answers: [string, Facilities, boolean?][]) => answers.reduce((state, [who, what, forOsm]) => says(state, who, what, forOsm), emptyState());

test('one person is not enough, and two are', () => {
  const one = play(['a', { def: true, atm: false }]);
  expect(stationFacilities(one, ID)).toEqual({ confirmed: {}, confirmedAt: {}, suggestions: [{ facility: 'def', has: true, by: 'a' }, { facility: 'atm', has: false, by: 'a' }] });
  const two = says(one, 'b', { def: true });
  expect(stationFacilities(two, ID)).toEqual({ confirmed: { def: true }, confirmedAt: { def: 2 }, suggestions: [{ facility: 'atm', has: false, by: 'a' }] });
  expect(confirmedFacilities(two)).toEqual([{ stationId: ID, facility: 'def', has: true, people: 2, forOsm: 2, at: 2 }]);
  expect(totals(two).size).toBe(0);
});

test('the same person twice is one person, also after moving to another key', () => {
  expect(stationFacilities(play(['a', { def: true }], ['a', { def: true }]), ID).confirmed).toEqual({});
  const moved = applyMove(play(['a', { def: true }]), 'a', 'b')!;
  expect(stationFacilities(says(moved, 'b', { def: true }), ID)).toEqual({ confirmed: {}, confirmedAt: {}, suggestions: [{ facility: 'def', has: true, by: 'b' }] });
});

test('what is confirmed changes only when more people say the opposite', () => {
  const yes = play(['a', { def: true }], ['b', { def: true }], ['c', { def: false }], ['d', { def: false }]);
  expect(stationFacilities(yes, ID).confirmed).toEqual({ def: true });
  expect(stationFacilities(says(yes, 'e', { def: false }), ID).confirmed).toEqual({ def: false });
  // Someone can take their word back.
  expect(stationFacilities(says(yes, 'b', { def: false }), ID).confirmed).toEqual({ def: false });
});

test('counts who agreed that OpenStreetMap gets it', () => {
  expect(confirmedFacilities(play(['a', { atm: true }, false], ['b', { atm: true }]))).toMatchObject([{ people: 2, forOsm: 1 }]);
});

test('says when what is confirmed was last said', () => {
  const state = play(['a', { def: true }], ['b', { def: true }], ['c', { def: false }], ['d', { def: true }]);
  expect(stationFacilities(state, ID).confirmedAt).toEqual({ def: 4 });
});
