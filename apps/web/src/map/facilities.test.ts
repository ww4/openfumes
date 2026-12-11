import { FACILITIES } from '@openfumes/protocol';
import { changedAnswers, facilityOrder, nextAnswer, sectionsFor } from './facilities.js';

test('what trucks need comes last, or first in truck mode', () => {
  expect(sectionsFor(false).map((s) => s.name)).toEqual(['Fuels', 'At the station', 'Paying', 'For trucks']);
  expect(sectionsFor(true).map((s) => s.name)).toEqual(['For trucks', 'Fuels', 'At the station', 'Paying']);
  expect(facilityOrder(true).slice(0, 4)).toEqual(['trucks', 'showers', 'regular', 'midgrade']);
});

test('every facility is in exactly one section', () => {
  for (const trucks of [false, true]) expect([...facilityOrder(trucks)].sort()).toEqual([...FACILITIES].sort());
});

test('a tap moves on from not sure to here, to not here, and back', () => {
  expect(['unknown', 'yes', 'no'].map((a) => nextAnswer(a as 'yes'))).toEqual(['yes', 'no', 'unknown']);
});

test('only what changed is sent, and not sure is never sent', () => {
  const known = { store: true, atm: false };
  expect(changedAnswers(known, { store: 'yes', atm: 'yes', air: 'no', cash: 'unknown' })).toEqual({ atm: true, air: false });
  expect(changedAnswers(known, { store: 'unknown' })).toEqual({});
});
