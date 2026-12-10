import { KIND_CLAIM, KIND_PLEDGE, KIND_POINTS, KIND_REPORT, KIND_STATION_PRICE } from './kinds.js';

test('kind numbers match the spec', () => {
  expect([KIND_REPORT, KIND_POINTS, KIND_PLEDGE, KIND_CLAIM, KIND_STATION_PRICE]).toEqual([1573, 1574, 1575, 1576, 31573]);
});
