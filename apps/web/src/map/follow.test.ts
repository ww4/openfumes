import type { LonLat } from '@openfumes/scorer/views';
import { Follower, LONG_AWAY_MS } from './follow.js';

/** A stand-in for the browser: one watch at a time, positions sent by hand, a page that can be hidden. */
function world(opts: { permission?: PermissionState | 'unknown'; mayMove?: boolean } = {}) {
  let send: PositionCallback | null = null;
  let hidden = false;
  let now = 1_000_000;
  let mayMove = opts.mayMove ?? true;
  const listeners = new Set<() => void>();
  const geolocation = {
    watchPosition: vi.fn((ok: PositionCallback, _no?: PositionErrorCallback | null, _opts?: PositionOptions) => { send = ok; return 7; }),
    clearWatch: vi.fn(() => { send = null; }),
  };
  const moves: { at: LonLat; closer: boolean }[] = [];
  const fixes: LonLat[] = [];
  const states: { following: boolean; watching: boolean }[] = [];
  const follower = new Follower({
    geolocation,
    permission: async () => opts.permission ?? 'granted',
    page: {
      get hidden() { return hidden; },
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    } as unknown as Document,
    now: () => now,
    onFix: (at) => fixes.push(at),
    moveTo: (at, closer) => moves.push({ at, closer }),
    mayMove: () => mayMove,
    onState: (s) => states.push(s),
  });
  return {
    follower, geolocation, moves, fixes, states,
    at: (lon: number, lat: number) => send?.({ coords: { longitude: lon, latitude: lat } } as GeolocationPosition),
    later: (ms: number) => { now += ms; },
    page: async (h: boolean) => { hidden = h; for (const f of listeners) f(); await Promise.resolve(); await Promise.resolve(); },
    block: (b: boolean) => { mayMove = !b; },
  };
}

test('with location already allowed, it watches and the map follows the device', async () => {
  const w = world();
  await w.follower.start();
  expect(w.geolocation.watchPosition).toHaveBeenCalledOnce();
  expect(w.geolocation.watchPosition.mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: true });
  w.at(-84.9, 38.1);
  w.at(-84.8, 38.2);
  expect(w.fixes).toEqual([[-84.9, 38.1], [-84.8, 38.2]]);
  expect(w.moves.map((m) => m.at)).toEqual([[-84.9, 38.1], [-84.8, 38.2]]);
  expect(w.states.at(-1)).toEqual({ following: true, watching: true });
});

test.each<PermissionState | 'unknown'>(['prompt', 'denied', 'unknown'])('never starts by itself when location is %s, so no question pops up', async (permission) => {
  const w = world({ permission });
  await w.follower.start();
  await w.page(true);
  await w.page(false);
  expect(w.geolocation.watchPosition).not.toHaveBeenCalled();
});

test('moving the map by hand stops following, but the dot keeps up', async () => {
  const w = world();
  await w.follower.start();
  w.at(-84.9, 38.1);
  w.follower.stopFollowing();
  w.at(-84.8, 38.2);
  expect(w.fixes).toHaveLength(2);
  expect(w.moves).toHaveLength(1);
  expect(w.states.at(-1)).toEqual({ following: false, watching: true });
});

test('the location button goes there at once with a recent fix, and follows again', async () => {
  const w = world();
  await w.follower.start();
  w.at(-84.9, 38.1);
  w.follower.stopFollowing();
  w.later(5_000);
  w.follower.locate();
  expect(w.moves.at(-1)).toEqual({ at: [-84.9, 38.1], closer: true });
  w.at(-84.8, 38.2);
  expect(w.moves.at(-1)).toEqual({ at: [-84.8, 38.2], closer: false });
});

test('without a recent fix, the button waits for the next one and then comes in close; it may ask for permission', async () => {
  const w = world({ permission: 'prompt' });
  await w.follower.start();
  w.follower.locate();
  expect(w.geolocation.watchPosition).toHaveBeenCalledOnce(); // a tap may bring up the browser's question
  expect(w.moves).toEqual([]);
  w.at(-84.9, 38.1);
  expect(w.moves).toEqual([{ at: [-84.9, 38.1], closer: true }]);
});

test('never pulls the map away while the person looks at a station, a search result or a route', async () => {
  const w = world();
  await w.follower.start();
  w.block(true);
  w.at(-84.9, 38.1);
  expect(w.fixes).toHaveLength(1);
  expect(w.moves).toEqual([]);
  w.block(false);
  w.at(-84.9, 38.1);
  expect(w.moves).toHaveLength(1);
});

test('stops watching while the page is hidden, and gets a new fix when it comes back', async () => {
  const w = world();
  await w.follower.start();
  await w.page(true);
  expect(w.geolocation.clearWatch).toHaveBeenCalledWith(7);
  expect(w.states.at(-1)?.watching).toBe(false);
  await w.page(false);
  expect(w.geolocation.watchPosition).toHaveBeenCalledTimes(2);
});

test('back after a short while, a map the person moved stays put; after a long while it goes back to them', async () => {
  const w = world();
  await w.follower.start();
  w.follower.stopFollowing();
  await w.page(true);
  w.later(60_000);
  await w.page(false);
  w.at(-84.9, 38.1);
  expect(w.moves).toEqual([]);

  w.follower.stopFollowing();
  await w.page(true);
  w.later(LONG_AWAY_MS);
  await w.page(false);
  w.at(-84.8, 38.2);
  expect(w.moves.map((m) => m.at)).toEqual([[-84.8, 38.2]]);
});

test('back after a long while with a station open, it does not move the map', async () => {
  const w = world();
  await w.follower.start();
  w.follower.stopFollowing();
  w.block(true);
  await w.page(true);
  w.later(LONG_AWAY_MS * 3);
  await w.page(false);
  w.at(-84.8, 38.2);
  expect(w.moves).toEqual([]);
  expect(w.follower.following).toBe(false);
});

test('stops for good when the map goes away', async () => {
  const w = world();
  await w.follower.start();
  w.follower.dispose();
  expect(w.geolocation.clearWatch).toHaveBeenCalled();
  await w.page(false);
  expect(w.geolocation.watchPosition).toHaveBeenCalledOnce();
});
