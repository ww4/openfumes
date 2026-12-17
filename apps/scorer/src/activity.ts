import { cellToBoundary, cellToLatLng, latLngToCell } from 'h3-js';
import type { ActivityView, LonLat } from './views.js';

/** H3 resolution 4: cells about 45 miles across, big enough that a cell says where, never who. */
export const ACTIVITY_RESOLUTION = 4;
/** Look back this many days, and further only while fewer than `ACTIVITY_MIN_CELLS` cells have a price. */
export const ACTIVITY_WINDOWS = [7, 30, 90] as const;
export const ACTIVITY_MIN_CELLS = 12;

/** A station that has a price, and when its newest price was seen */
export interface PricedPlace {
  lat: number;
  lon: number;
  /** Unix seconds */
  newest: number;
}

/**
 * Where stations have recent prices, as map cells shaded 1 to 3 against the busiest cell.
 * It counts stations, not reports or the people who sent them, and keeps no times.
 */
export function activity(places: Iterable<PricedPlace>, now: number): ActivityView {
  const cells = [...places].map(({ lat, lon, newest }) => ({ cell: latLngToCell(lat, lon, ACTIVITY_RESOLUTION), age: now - newest }));
  let days: ActivityView['days'] = ACTIVITY_WINDOWS[0];
  let counts = new Map<string, number>();
  for (const window of ACTIVITY_WINDOWS) {
    days = window;
    counts = new Map();
    for (const { cell, age } of cells) if (age < window * 86_400) counts.set(cell, (counts.get(cell) ?? 0) + 1);
    if (counts.size >= ACTIVITY_MIN_CELLS) break;
  }
  const busiest = Math.max(0, ...counts.values());
  return {
    days,
    cells: [...counts].map(([id, n]) => {
      const [lat, lon] = cellToLatLng(id);
      const outline = cellToBoundary(id, true) as LonLat[];
      return { id, center: [lon, lat], outline: [...outline, outline[0]!], shade: shade(n, busiest) };
    }),
  };
}

function shade(n: number, busiest: number): 1 | 2 | 3 {
  return n >= busiest * 0.6 ? 3 : n >= busiest * 0.25 ? 2 : 1;
}
