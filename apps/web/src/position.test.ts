import { direction, directionsUrl, isDriving, remember, whereAt, type Fix } from './position.js';

test.each([
  [[-89.8, 38.6], 'north'],
  [[-89.7, 38.5], 'east'],
  [[-89.8, 38.4], 'south'],
  [[-89.9, 38.5], 'west'],
  [[-89.9, 38.58], 'northwest'],
] as const)('%j is to the %s', (to, expected) => expect(direction([-89.8, 38.5], [...to])).toBe(expected));

test('directions open the maps app of the device', () => {
  expect(directionsUrl(38.5, -89.8, 'Joe & Sons', 'Mozilla/5.0 (Linux; Android 16)')).toBe('geo:0,0?q=38.5,-89.8(Joe%20%26%20Sons)');
  expect(directionsUrl(38.5, -89.8, 'x', 'Mozilla/5.0 (iPhone)')).toContain('maps.apple.com');
  expect(directionsUrl(38.5, -89.8, 'x', 'Mozilla/5.0 (X11; Linux x86_64)')).toContain('openstreetmap.org');
});

describe('the trail of a moving phone', () => {
  const T = 1_796_850_000_000;
  const fix = (seconds: number, lat: number, speed: number | null = null): Fix => ({ at: [-89.8, lat], time: T + seconds * 1000, speed });

  test('between two fixes, a photo is from in between', () => {
    expect(whereAt([fix(0, 38.5, 25), fix(20, 38.51, 25)], T + 5000)).toEqual([-89.8, expect.closeTo(38.5025)]);
  });
  test('with one fix, it counts only if the phone cannot have gone far since', () => {
    expect(whereAt([fix(0, 38.5, 25)], T + 4000)).toEqual([-89.8, 38.5]);
    expect(whereAt([fix(0, 38.5, 25)], T + 20_000)).toBeNull();
    expect(whereAt([fix(0, 38.5, 0)], T + 20_000)).toEqual([-89.8, 38.5]);
    expect(whereAt([fix(0, 38.5)], T + 20_000)).toBeNull();
    expect(whereAt([], T)).toBeNull();
  });
  test('old fixes are dropped', () => {
    expect(remember([fix(0, 38.5), fix(100, 38.6)], fix(200, 38.7))).toEqual([fix(100, 38.6), fix(200, 38.7)]);
  });
  test('driving is told from the speed, or from the distance when there is none', () => {
    expect(isDriving([fix(0, 38.5, 15)], T)).toBe(true);
    expect(isDriving([fix(0, 38.5, 1.5)], T)).toBe(false);
    expect(isDriving([fix(0, 38.5), fix(10, 38.502)], T + 10_000)).toBe(true);
    expect(isDriving([fix(0, 38.5), fix(10, 38.5001)], T + 10_000)).toBe(false);
    expect(isDriving([fix(0, 38.5, 15)], T + 60_000)).toBe(false);
  });
});
