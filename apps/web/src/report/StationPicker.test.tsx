import { render, screen } from '@testing-library/react';
import { StationPicker } from './StationPicker.js';

const station = (n: number, lat: number) => ({ id: `osm:node/${n}`, name: `Stop ${n}`, brand: null, lat, lon: -89.8, prices: [], estimate: {} });

test('lists the 10 nearest stations, nearest first', async () => {
  vi.stubGlobal('fetch', async () => Response.json(Array.from({ length: 15 }, (_, i) => station(i + 1, 38.5 + (15 - i) * 0.002))));
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 38.5, longitude: -89.8 } } as GeolocationPosition) } });
  render(<StationPicker onPick={() => {}} />);
  const names = (await screen.findAllByRole('button')).map((b) => b.textContent);
  expect(names).toHaveLength(10);
  expect(names[0]).toMatch(/^Stop 15/);
});

test('without a position, it points to the map', async () => {
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (_: unknown, no: PositionErrorCallback) => no({} as GeolocationPositionError) } });
  render(<StationPicker onPick={() => {}} />);
  expect(await screen.findByText(/Choose your station on the map/)).toBeTruthy();
});
