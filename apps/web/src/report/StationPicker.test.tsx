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

describe('at a station', () => {
  const here = (lat: number) => vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: lat, longitude: -89.8 } } as GeolocationPosition) } });
  const stations = [station(1, 38.5), station(2, 38.5005), station(3, 38.51)];

  test('the one the person is at is chosen without asking', async () => {
    vi.stubGlobal('fetch', async () => Response.json(stations));
    here(38.5004); // about 11 m from stop 2 and 44 m from stop 1
    const chosen = vi.fn();
    render(<StationPicker onPick={() => {}} onAtStation={chosen} />);
    await vi.waitFor(() => expect(chosen).toHaveBeenCalledOnce());
    expect(chosen.mock.calls[0]![0].id).toBe('osm:node/2');
  });

  test('away from every station, or after saying it is another one, the person chooses', async () => {
    vi.stubGlobal('fetch', async () => Response.json(stations));
    here(38.49); // more than a kilometre away
    const chosen = vi.fn();
    render(<StationPicker onPick={() => {}} onAtStation={chosen} />);
    expect(await screen.findAllByRole('button')).toHaveLength(3);
    here(38.5004);
    render(<StationPicker onPick={() => {}} />);
    expect(chosen).not.toHaveBeenCalled();
  });
});
