import { StationIndex, type Bbox, type Site } from './stationIndex.js';
import type { LonLat } from './views.js';

const M_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;

/** The route's bounding box, grown by the corridor on every side. */
export function corridorBox(line: LonLat[], corridorM: number): Bbox {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of line) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const padLat = corridorM / M_PER_DEGREE;
  const padLon = padLat / longitudeRatio(Math.max(Math.abs(south), Math.abs(north)));
  return [west - padLon, south - padLat, east + padLon, north + padLat];
}

/** Stations or chargers within `corridorM` of the line, with their distance along it and from it, in driving order. */
export function stationsAlongRoute<T extends Site>(
  line: LonLat[],
  stations: Iterable<T>,
  corridorM: number,
): { station: T; alongM: number; offsetM: number }[] {
  const index = new StationIndex(stations);
  const nearest = new Map<string, { station: T; alongM: number; offsetM: number }>();
  let travelled = 0;

  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    // Flat-earth metres around the segment's start. Route segments are short enough for this to be accurate.
    const scale = longitudeRatio((a[1] + b[1]) / 2) * M_PER_DEGREE;
    const dx = (b[0] - a[0]) * scale;
    const dy = (b[1] - a[1]) * M_PER_DEGREE;
    const length = Math.hypot(dx, dy);

    for (const station of index.within(corridorBox([a, b], corridorM))) {
      const x = (station.lon - a[0]) * scale;
      const y = (station.lat - a[1]) * M_PER_DEGREE;
      const t = length === 0 ? 0 : Math.min(1, Math.max(0, (x * dx + y * dy) / length ** 2));
      const offsetM = Math.hypot(x - t * dx, y - t * dy);
      if (offsetM <= corridorM && offsetM < (nearest.get(station.id)?.offsetM ?? Infinity)) {
        nearest.set(station.id, { station, alongM: travelled + t * length, offsetM });
      }
    }
    travelled += length;
  }
  return [...nearest.values()].sort((p, q) => p.alongM - q.alongM);
}

/** How much shorter a degree of longitude is than a degree of latitude. */
function longitudeRatio(lat: number): number {
  return Math.cos((lat * Math.PI) / 180);
}
