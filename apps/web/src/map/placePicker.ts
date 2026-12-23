import type { StationView } from '@openfumes/scorer/views';
import type { Place } from '../api/geocode.js';

/** How long to look for the station a place stands for before settling for the pin */
export const PICK_TIMEOUT_MS = 6000;

interface Deps {
  /** The station the place stands for, or null */
  find: (place: Place) => Promise<StationView | null>;
  /** Show the place: move the map there and pin it */
  show: (place: Place) => void;
  /** Open the station in place of the pin */
  open: (station: StationView) => void;
  timeoutMs?: number;
}

/**
 * Picks a place found by search: it is pinned at once, and when the lookup finds the station it stands for, that opens
 * instead. Only the latest pick counts, and `cancel` drops a pending one, so a slow answer never pulls the map back after
 * the person has moved on, by tapping a station, picking something else, panning the map or anything else.
 */
export function placePicker({ find, show, open, timeoutMs = PICK_TIMEOUT_MS }: Deps) {
  let latest = 0;
  return {
    async pick(place: Place): Promise<void> {
      const mine = ++latest;
      show(place);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
      const station = await Promise.race([find(place).catch(() => null), late]);
      clearTimeout(timer);
      if (station && mine === latest) open(station);
    },
    cancel(): void {
      latest++;
    },
  };
}
