import type { StationView } from '@openfumes/scorer/views';
import { cameBack, leave } from './comeBack.js';

const station = { id: 'osm:node/1', name: 'Corner Fuel' } as StationView;
const look = { center: [-85, 38] as [number, number], zoom: 14.2 };
beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

test('an app that had to start again finds what was open, once', () => {
  leave({ station, look });
  expect(cameBack()).toEqual({ station, look });
  expect(cameBack()).toBeNull();
});

test('coming back to an app that is still there forgets it', () => {
  leave({ station, look });
  document.dispatchEvent(new Event('visibilitychange')); // jsdom says the page is visible
  expect(cameBack()).toBeNull();
});

test('after an hour the app starts as usual', () => {
  vi.useFakeTimers();
  leave({ station, look });
  vi.advanceTimersByTime(61 * 60_000);
  expect(cameBack()).toBeNull();
});

test('something else in storage does no harm', () => {
  localStorage.setItem('openfumes-left', '{');
  expect(cameBack()).toBeNull();
});
