import { deviceCountry, openingBox, reach } from './where.js';

test.each([
  ['America/Toronto', 'CA'], ['America/St_Johns', 'CA'], ['America/Vancouver', 'CA'], ['Canada/Eastern', 'CA'],
  ['America/New_York', 'US'], ['America/Detroit', 'US'], ['America/Los_Angeles', 'US'], ['Europe/London', 'US'], ['UTC', 'US'],
])('a phone on %s time is taken to be in %s', (zone, country) => expect(deviceCountry(zone)).toBe(country));

test('says how far it looks the way signs there do', () => {
  expect([reach('US').around, reach('US').beside, reach('CA').around, reach('CA').beside]).toEqual(['25 miles', '1.2 miles', '40 km', '2 km']);
});

test('the map opens on the part of Canada that the phone keeps the time of, and in the US as it always did', () => {
  const holds = (zone: string, [lon, lat]: [number, number]) => { const [w, s, e, n] = openingBox(zone); return lon > w && lon < e && lat > s && lat < n; };
  expect(holds('America/Toronto', [-79.38, 43.65]) && holds('America/Toronto', [-73.57, 45.5])).toBe(true);
  expect(holds('America/Vancouver', [-123.1, 49.28])).toBe(true);
  expect(holds('America/St_Johns', [-52.71, 47.56])).toBe(true);
  expect(openingBox('America/Iqaluit')).toEqual([-128, 42, -53, 58]);
  for (const zone of ['America/New_York', 'America/Detroit', 'Europe/London']) expect(openingBox(zone)).toEqual([-125, 24, -66, 50]);
});
