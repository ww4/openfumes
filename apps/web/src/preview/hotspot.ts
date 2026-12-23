// Where the preview starts: a place with plenty of recent prices, a different one each time it is opened.
import type { ActivityCell, LonLat, StationView } from '@openfumes/scorer/views';
import { getActivity, getStations } from '../api/client.js';
import { shownPrices } from '../prices.js';
import { distanceM } from '../position.js';

/** A place with fewer stations with a price than this is not worth opening the preview on */
export const ENOUGH_PRICES = 3;
/** The stations shown around the one picked, so the map opens at a scale where prices can be read */
const AROUND_M = 15_000;
/** Areas looked at before giving up, each one more request */
const TRIES = 6;

const priced = (s: StationView) => shownPrices(s).some((p) => p.freshness !== 'expired');

/** The busiest areas first, in a random order among those that are as busy. */
export function order(cells: ActivityCell[], random: () => number): ActivityCell[] {
  return cells.map((cell) => ({ cell, key: cell.shade + random() })).sort((a, b) => b.key - a.key).map(({ cell }) => cell);
}

function box(outline: LonLat[]): [number, number, number, number] {
  const lons = outline.map((p) => p[0]);
  const lats = outline.map((p) => p[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/**
 * The stations to bring into view first: one with a price, picked at random in a busy area, and the others with prices
 * around it. Null when no area has enough prices, or the server cannot say.
 */
export async function findHotSpot(random: () => number = Math.random): Promise<LonLat[] | null> {
  const cells = await getActivity().then(({ data }) => data.cells, () => []);
  for (const cell of order(cells, random).slice(0, TRIES)) {
    const found = await getStations(box(cell.outline)).then(({ data }) => data.filter(priced), () => []);
    if (found.length < ENOUGH_PRICES) continue;
    const anchor = found[Math.floor(random() * found.length)]!;
    const near = found.filter((s) => distanceM([anchor.lon, anchor.lat], [s.lon, s.lat]) <= AROUND_M);
    return (near.length >= ENOUGH_PRICES ? near : found).map((s) => [s.lon, s.lat]);
  }
  return null;
}
