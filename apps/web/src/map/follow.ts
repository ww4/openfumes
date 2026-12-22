import type { LonLat } from '@openfumes/scorer/views';

/** Back after this long, the map goes back to where the device is, unless the person is looking at something */
export const LONG_AWAY_MS = 10 * 60_000;
/** A fix this recent is good enough to move the map to at once */
const FRESH_MS = 30_000;
const OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 };

export interface FollowDeps {
  geolocation: Pick<Geolocation, 'watchPosition' | 'clearWatch'> | undefined;
  /** Whether the person already allowed location. Asking it never shows a prompt. */
  permission: () => Promise<PermissionState | 'unknown'>;
  page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>;
  now: () => number;
  /** Each new position, for the dot and for what measures from the device */
  onFix: (at: LonLat) => void;
  /** Bring the device into view. `closer` when the person asked for it, so the map comes in close enough to see the stations. */
  moveTo: (at: LonLat, closer: boolean) => void;
  /** False while the person is looking at something else: a station, a search result, a route, the list or another tab */
  mayMove: () => boolean;
  /** Following on or off, and whether positions come in at all, for the button */
  onState: (state: { following: boolean; watching: boolean }) => void;
}

/**
 * Keeps the device's position current while the map is on the screen, and keeps the map on it until the person moves the
 * map themselves. Positions stay on the device. It only starts by itself when location is already allowed, so it never
 * brings up the browser's question; the location button and the Map tab do, as a tap on them always has.
 */
export class Follower {
  readonly #deps: FollowDeps;
  #following = true;
  #watch: number | null = null;
  #last: { at: LonLat; time: number } | null = null;
  #hiddenAt: number | null = null;
  #disposed = false;
  readonly #onVisibility = () => void this.#visibility();

  constructor(deps: FollowDeps) {
    this.#deps = deps;
    deps.page.addEventListener('visibilitychange', this.#onVisibility);
  }

  /** Start watching if location is already allowed and the page is on the screen. */
  async start(): Promise<void> {
    if (this.#deps.page.hidden || (await this.#deps.permission()) !== 'granted' || this.#disposed) return;
    this.#startWatch();
  }

  /** The location button, or the Map tab tapped again: go to the device and follow it. May bring up the browser's question. */
  locate(): void {
    this.#following = true;
    if (this.#last && this.#deps.now() - this.#last.time < FRESH_MS) this.#deps.moveTo(this.#last.at, true);
    else this.#pendingCloser = true;
    this.#startWatch();
    this.#tell();
  }

  /** The person moved the map themselves, or the app showed them something else: stop following. */
  stopFollowing(): void {
    if (!this.#following) return;
    this.#following = false;
    this.#pendingCloser = false;
    this.#tell();
  }

  get following(): boolean {
    return this.#following;
  }

  dispose(): void {
    this.#disposed = true;
    this.#stopWatch();
    this.#deps.page.removeEventListener('visibilitychange', this.#onVisibility);
  }

  /** The first fix after a tap brings the map in close; later ones only keep it centred */
  #pendingCloser = false;

  #fix(at: LonLat): void {
    this.#last = { at, time: this.#deps.now() };
    this.#deps.onFix(at);
    if (this.#following && this.#deps.mayMove()) {
      this.#deps.moveTo(at, this.#pendingCloser);
      this.#pendingCloser = false;
    }
  }

  async #visibility(): Promise<void> {
    const { page, now } = this.#deps;
    if (page.hidden) {
      // Nothing is drawn while the page is away, so save the battery.
      this.#hiddenAt = now();
      this.#stopWatch();
      return;
    }
    const away = this.#hiddenAt === null ? 0 : now() - this.#hiddenAt;
    this.#hiddenAt = null;
    if (away >= LONG_AWAY_MS && this.#deps.mayMove()) this.#following = true;
    await this.start();
    this.#tell();
  }

  #startWatch(): void {
    const { geolocation } = this.#deps;
    if (this.#watch !== null || !geolocation) return;
    this.#watch = geolocation.watchPosition(
      ({ coords }) => this.#fix([coords.longitude, coords.latitude]),
      () => {}, // the dot stays where it was; the button still works
      OPTIONS,
    );
    this.#tell();
  }

  #stopWatch(): void {
    if (this.#watch === null) return;
    this.#deps.geolocation?.clearWatch(this.#watch);
    this.#watch = null;
    this.#tell();
  }

  #tell(): void {
    this.#deps.onState({ following: this.#following, watching: this.#watch !== null });
  }
}

/** Whether location is already allowed, without ever asking. Browsers without a way to tell count as not yet. */
export async function locationPermission(): Promise<PermissionState | 'unknown'> {
  try {
    return (await navigator.permissions?.query({ name: 'geolocation' }))?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
