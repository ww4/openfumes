import type { StationView } from '@openfumes/scorer/views';
import type { Place } from '../api/geocode.js';
import { placePicker } from './placePicker.js';

const place = (label: string): Place => ({ label, at: [-122.9, 46.3] });
const station = (name: string) => ({ id: `osm:way/${name}`, name }) as StationView;

function setup(find: (p: Place) => Promise<StationView | null>) {
  const show = vi.fn();
  const open = vi.fn();
  return { picker: placePicker({ find, show, open, timeoutMs: 1000 }), show, open };
}

afterEach(() => vi.useRealTimers());

test('the place is pinned at once, and the station opens when it is found', async () => {
  const { picker, show, open } = setup(async () => station('space-age'));
  await picker.pick(place('Space Age Travel Center'));
  expect(show).toHaveBeenCalledWith(place('Space Age Travel Center'));
  expect(open).toHaveBeenCalledWith(station('space-age'));
});

test('a late answer for an earlier pick does nothing', async () => {
  let answerFirst: (s: StationView) => void = () => {};
  const { picker, open } = setup((p) => (p.label === 'first' ? new Promise((resolve) => { answerFirst = resolve; }) : Promise.resolve(null)));
  const first = picker.pick(place('first'));
  await picker.pick(place('second'));
  answerFirst(station('first'));
  await first;
  expect(open).not.toHaveBeenCalled();
});

test('a pick the person moved on from (cancel) does not open anything', async () => {
  let answer: (s: StationView) => void = () => {};
  const { picker, open, show } = setup(() => new Promise((resolve) => { answer = resolve; }));
  const pending = picker.pick(place('Space Age Travel Center'));
  picker.cancel(); // tapped a station, panned the map, tapped location ...
  answer(station('space-age'));
  await pending;
  expect(show).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
});

test('a lookup that fails or never answers leaves the pin, and gives up in time', async () => {
  vi.useFakeTimers();
  const failing = setup(async () => { throw new Error('down'); });
  await failing.picker.pick(place('a'));
  expect(failing.open).not.toHaveBeenCalled();

  const never = setup(() => new Promise(() => {}));
  const pending = never.picker.pick(place('b'));
  await vi.advanceTimersByTimeAsync(1000);
  await pending; // settles at the timeout
  expect(never.show).toHaveBeenCalledOnce();
  expect(never.open).not.toHaveBeenCalled();
});
