import type { StationView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MapSearch, readCoordinates } from './MapSearch.js';

const station = (n: number, name: string, more: Partial<StationView> = {}): StationView => ({
  id: `osm:node/${n}`, name, brand: null, lat: 38.1, lon: -84.9, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0,
  nameSource: 'osm', nameSuggestions: [], nameLinks: [], ...more,
});
const photon = { features: [{ geometry: { coordinates: [-84.87, 38.2] }, properties: { osm_key: 'place', name: 'Frankfort', state: 'Kentucky' } }] };

function serve(stations: StationView[] | 'down', places: object | 'down' = photon) {
  const fetch = vi.fn(async (url: string) => {
    const answer = String(url).includes('/v1/search') ? stations : places;
    return answer === 'down' ? new Response('', { status: 503 }) : Response.json(answer);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
function setup() {
  const on = { onStation: vi.fn(), onPlace: vi.fn() };
  render(<MapSearch near={() => [-84.9, 38.1]} {...on} />);
  return { ...on, user: userEvent.setup(), box: screen.getByRole('searchbox', { name: 'Search for a station or place' }) };
}

test('reads coordinates either way round', () => {
  expect(readCoordinates('38.1368, -84.9085')).toEqual([-84.9085, 38.1368]);
  expect(readCoordinates('38.1368 -84.9085')).toEqual([-84.9085, 38.1368]);
  expect(readCoordinates('-84.9085, 38.1368')).toEqual([-84.9085, 38.1368]);
  expect(readCoordinates('Exit 9')).toBeNull();
  expect(readCoordinates('200, 300')).toBeNull();
});

test('shows stations first, then places, and opens the station picked', async () => {
  const fetch = serve([station(1, 'Frankfort Truck Stop', { address: 'US 127, Frankfort' })]);
  const { user, box, onStation, onPlace } = setup();
  await user.type(box, 'frankfort');
  const first = await screen.findByRole('button', { name: /Frankfort Truck Stop/ });
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Frankfort Truck StopUS 127, Frankfort', 'Frankfort, Kentucky']);
  expect(screen.getByText('Stations')).toBeTruthy();
  expect(String(fetch.mock.calls.find(([u]) => String(u).includes('/v1/search'))![0])).toContain('near=-84.900%2C38.100');
  await user.click(first);
  expect(onStation).toHaveBeenCalledWith(expect.objectContaining({ id: 'osm:node/1' }));
  expect(onPlace).not.toHaveBeenCalled();
  expect((box as HTMLInputElement).value).toBe('');
});

test('a place goes to the map, and Enter takes the first answer', async () => {
  serve([]);
  const { user, box, onPlace } = setup();
  await user.type(box, 'frankfort');
  await screen.findByRole('button', { name: 'Frankfort, Kentucky' });
  await user.keyboard('{Enter}');
  expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ label: 'Frankfort, Kentucky', at: [-84.87, 38.2], kind: 'place=' }));
});

test('coordinates go straight there, without asking anyone', async () => {
  const fetch = serve([]);
  const { user, box, onPlace } = setup();
  await user.type(box, '38.1368, -84.9085{Enter}');
  expect(onPlace).toHaveBeenCalledWith({ label: '38.1368, -84.9085', at: [-84.9085, 38.1368] });
  expect(fetch).not.toHaveBeenCalled();
});

test('says when nothing was found, and when the search did not answer', async () => {
  serve([], { features: [] });
  const { user, box } = setup();
  await user.type(box, 'zzzq');
  expect((await screen.findByRole('status', {}, { timeout: 3000 })).textContent).toMatch(/Nothing found/);
  await user.clear(box);
  serve('down', 'down');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await user.type(box, 'qqqz');
  await vi.waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/did not answer/), { timeout: 3000 });
});

test("a station named from a store list says so in the results", async () => {
  serve([station(2, 'Frankfort Truck Stop (Midway)', { nameSource: 'list', nameFrom: 'Valero' })], { features: [] });
  const { user, box } = setup();
  await user.type(box, 'frankfort truck');
  expect((await screen.findByRole('button', { name: /Frankfort Truck Stop/ })).textContent).toContain("name from Valero's store list");
});

test('the same address in two towns: Enter waits for the person to pick', async () => {
  serve([
    station(1, 'Space Age', { address: '4140 Southeast Harrison Street, Milwaukie', addressMatch: true }),
    station(2, 'Speedway', { address: '4140 Southeast Harrison Street, Frankfort', addressMatch: true }),
  ], { features: [] });
  const { user, box, onStation } = setup();
  await user.type(box, '4140 SE Harrison St');
  expect((await screen.findByRole('button', { name: /Space Age/ })).textContent).toContain('At the address you typed');
  await user.keyboard('{Enter}');
  expect(onStation).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /Speedway/ }));
  expect(onStation).toHaveBeenCalledWith(expect.objectContaining({ id: 'osm:node/2' }));
});
