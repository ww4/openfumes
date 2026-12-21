import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MissingStation, noteUrl, TRUCK_NOTE } from './MissingStation.js';

const station = (n: number, lat: number) => ({ id: `osm:node/${n}`, name: `Stop ${n}`, brand: null, lat, lon: -89.8, prices: [], estimate: {} });
const here = (lat: number) => vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: lat, longitude: -89.8 } } as GeolocationPosition) } });
const link = () => screen.getByRole('link', { name: 'Leave a note on OpenStreetMap' }).getAttribute('href');

test('the note page opens where the person is', () => {
  expect(noteUrl([-89.8123, 38.5])).toBe('https://www.openstreetmap.org/note/new#map=19/38.50000/-89.81230');
  expect(noteUrl(null)).toBe('https://www.openstreetmap.org/note/new');
});

test('offers the stations right here first, and one of them can be chosen', async () => {
  vi.stubGlobal('fetch', async () => Response.json([station(1, 38.5005), station(2, 38.6)]));
  here(38.5);
  const pick = vi.fn();
  render(<MissingStation onPick={pick} onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: /Stop 1/ }));
  expect(pick.mock.calls[0]![0].id).toBe('osm:node/1');
  expect(screen.queryByText(/Stop 2/)).toBeNull();
});

test('when it is none of them, sends the person to OpenStreetMap', async () => {
  vi.stubGlobal('fetch', async () => Response.json([station(1, 38.5005)]));
  here(38.5);
  render(<MissingStation onPick={() => {}} onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'No, it is not on the list' }));
  expect(link()).toBe('https://www.openstreetmap.org/note/new#map=19/38.50000/-89.80000');
});

test('with nothing near, or no location, goes straight to OpenStreetMap', async () => {
  vi.stubGlobal('fetch', async () => Response.json([station(1, 38.6)]));
  here(38.5);
  const { unmount } = render(<MissingStation onPick={() => {}} onClose={() => {}} />);
  await screen.findByRole('link', { name: 'Leave a note on OpenStreetMap' });
  unmount();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (_: unknown, no: PositionErrorCallback) => no({} as GeolocationPositionError) } });
  render(<MissingStation onPick={() => {}} onClose={() => {}} />);
  await screen.findByText(/find the station on the map there/);
  expect(link()).toBe('https://www.openstreetmap.org/note/new');
});

test('for a truck stop, offers a note to start from and a way to copy it', async () => {
  vi.stubGlobal('fetch', async () => Response.json([]));
  here(38.5);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  render(<MissingStation trucks onPick={() => {}} onClose={() => {}} />);
  await screen.findByRole('link', { name: 'Leave a note on OpenStreetMap' });
  expect(screen.getByText(/put the pin on the truck pumps/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Copy this text' }));
  expect(writeText).toHaveBeenCalledWith(TRUCK_NOTE);
  expect(TRUCK_NOTE).toMatch(/Semi trucks can fill up here/);
  expect(screen.getByRole('status').textContent).toMatch(/Copied/);
});
