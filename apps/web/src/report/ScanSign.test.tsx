import type { StationView } from '@openfumes/scorer/views';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NearbyStation } from '../api/nearest.js';
import type { Scanned } from '../scan/understand.js';
import { findStation } from './findStation.js';
import { ScanPhoto } from './ScanPhoto.js';
import { ScanSign } from './ScanSign.js';

const station = (n: number, name: string, lat: number) =>
  ({ id: `osm:node/${n}`, name, brand: null, lat, lon: -89.8, prices: [], pumps: [], estimate: {} }) as unknown as StationView;
const sign = (over: Partial<Extract<Scanned, { kind: 'sign' }>> = {}): Scanned =>
  ({ kind: 'sign', prices: [{ fuel: 'regular', mills: 3099, payment: 'credit', sure: true }], takenAt: null, at: [-89.8, 38.5], words: [], ...over });
const photo = () => new File(['x'], 'photo.jpg', { type: 'image/jpeg' });

describe('which station a sign is from', () => {
  const near = (...list: [string, number][]): NearbyStation[] => list.map(([name, awayM], i) => ({ station: station(i, name, 38.5), awayM }));
  test.each<[string, NearbyStation[], string[], string | null]>([
    ['the only one near', near(['Shell', 90], ['BP', 900]), [], 'Shell'],
    ['the one whose name is on it', near(['Shell', 90], ['Marathon', 140]), ['MARATHON', 'Food Mart'], 'Marathon'],
    ['unclear at a crossing with two', near(['Shell', 90], ['Marathon', 140]), ['Food Mart'], null],
    ['unclear when both have the name', near(['Shell', 90], ['Shell', 140]), ['Shell'], null],
    ['unclear when none is near', near(['Shell', 700]), ['Shell'], null],
    ['not BP because of a word with those letters', near(['BP', 90], ['Shell', 100]), ['SUBPRIME'], null],
  ])('%s', (_name, stations, words, expected) => {
    expect(findStation(stations, words).sure?.station.name ?? null).toBe(expected);
  });
  test('the choices start with the ones whose name is on the sign, and none is far away', () => {
    expect(findStation(near(['Shell', 90], ['Marathon', 140], ['BP', 5000]), ['Food Mart']).choices.map((c) => c.station.name)).toEqual(['Shell', 'Marathon']);
  });
});

function setup(stations: StationView[], scanned: Scanned, geolocation: Partial<Geolocation> = { getCurrentPosition: (_ok, no) => no?.({} as GeolocationPositionError) }) {
  vi.stubGlobal('fetch', async () => Response.json(stations));
  vi.stubGlobal('navigator', { onLine: true, geolocation });
  const onPick = vi.fn();
  render(<ScanSign onPick={onPick} scan={async () => scanned} />);
  return { onPick, user: userEvent.setup() };
}

test('a photo of a sign finds its station, and where it was taken goes no further', async () => {
  const { onPick, user } = setup([station(1, 'Shell', 38.501), station(2, 'BP', 38.53)], sign({ words: ['Shell'] }));
  await user.upload(screen.getByLabelText('Choose a photo'), photo());
  await vi.waitFor(() => expect(onPick).toHaveBeenCalledOnce());
  const [picked, scanned, found] = onPick.mock.calls[0]!;
  expect(picked.name).toBe('Shell');
  expect(found).toBe('photo');
  expect(scanned).toMatchObject({ kind: 'sign', at: null, words: [] });
});

test('with two stations at the crossing, it asks', async () => {
  const { onPick, user } = setup([station(1, 'Shell', 38.501), station(2, 'BP', 38.5015)], sign());
  await user.upload(screen.getByLabelText('Choose a photo'), photo());
  expect(await screen.findByText(/Which station are they from/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /^BP/ }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: 'BP' }), expect.objectContaining({ kind: 'sign' }), null);
});

test('without a place in the photo, the person chooses', async () => {
  const { onPick, user } = setup([station(1, 'Shell', 38.501)], sign({ at: null }));
  await user.upload(screen.getByLabelText('Choose a photo'), photo());
  expect(await screen.findByText(/does not say where it was taken/)).toBeTruthy();
  expect(onPick).not.toHaveBeenCalled();
});

test('a photo from the camera is matched to where the phone was', async () => {
  const { onPick, user } = setup([station(1, 'Shell', 38.501)], sign({ at: null }), {
    getCurrentPosition: (ok) => ok({ coords: { latitude: 38.5, longitude: -89.8 } } as GeolocationPosition),
    watchPosition: (ok) => { ok({ coords: { latitude: 38.5, longitude: -89.8, speed: 0 }, timestamp: Date.now() } as GeolocationPosition); return 1; },
    clearWatch: () => {},
  });
  await user.upload(screen.getByLabelText('Take a photo'), photo());
  await vi.waitFor(() => expect(onPick).toHaveBeenCalledOnce());
});

test('it never offers the camera to someone who may be driving', async () => {
  let move = (_speed: number) => {};
  const { user } = setup([], sign(), {
    getCurrentPosition: (_ok, no) => no?.({} as GeolocationPositionError),
    watchPosition: (ok) => { move = (speed) => ok({ coords: { latitude: 38.5, longitude: -89.8, speed }, timestamp: Date.now() } as GeolocationPosition); return 1; },
    clearWatch: () => {},
  });
  expect(screen.getByLabelText('Take a photo')).toBeTruthy();
  act(() => move(20));
  expect(screen.queryByLabelText('Take a photo')).toBeNull();
  expect(screen.queryByLabelText('Choose a photo')).toBeNull();
  expect(screen.getByText(/report at your next stop/)).toBeTruthy();
  act(() => move(0));
  expect(screen.getByLabelText('Take a photo')).toBeTruthy();
  act(() => move(20));
  await user.click(screen.getByRole('button', { name: 'I am a passenger' }));
  expect(screen.getByLabelText('Take a photo')).toBeTruthy();
});

test('a passenger is asked again after an hour', async () => {
  vi.useFakeTimers({ now: Date.now() + 2 * 3_600_000 });
  render(<ScanPhoto hint="" driving onScanned={() => ''} />);
  expect(screen.getByRole('button', { name: 'I am a passenger' })).toBeTruthy();
  vi.useRealTimers();
});
