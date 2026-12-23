import type { LonLat, StationView } from '@openfumes/scorer/views';

// A link to a chain's website opens beside the app, which is still there as it was when the person comes back. But a
// phone short of memory may have closed the app meanwhile, and then it starts again. So the open station and the place on
// the map are kept in this browser while the person is away, and nowhere else.

export interface Look {
  center: LonLat;
  zoom: number;
}
export interface Left {
  station: StationView;
  look: Look | null;
}

const KEY = 'openfumes-left';
/** After this long, whoever opens the app wants to see where they are now */
const KEEP_MS = 60 * 60_000;

/** Remember what is open, until the app shows again. */
export function leave(left: Left): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...left, at: Date.now() }));
  } catch {
    return; // storage is full or blocked: the app is most likely still there anyway
  }
  const back = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', back);
    forget();
  };
  document.addEventListener('visibilitychange', back);
}

/** What was open when the person left, if the app had to start again since. Only the first to ask gets it. */
export function cameBack(): Left | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Left & { at: number }) | null;
    forget();
    return saved && Date.now() - saved.at < KEEP_MS ? { station: saved.station, look: saved.look } : null;
  } catch {
    return null;
  }
}

function forget(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Then there was nothing to forget.
  }
}
