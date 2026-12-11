import type { LonLat } from '@openfumes/scorer/views';

/** The device's position. Rejects when it is refused or unavailable. `fresh` asks for a recent, precise one, at some cost in time. */
export function currentPosition(fresh = false): Promise<LonLat> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('No geolocation'));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve([coords.longitude, coords.latitude]),
      reject,
      fresh ? { timeout: 10_000, maximumAge: 10_000, enableHighAccuracy: true } : { timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

/** Distance in metres, accurate enough over the few miles it is used for. */
export function distanceM([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): number {
  const scale = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lon2 - lon1) * scale, lat2 - lat1) * 111_195;
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

/** The compass direction from one point to another, in words. */
export function direction([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): string {
  const scale = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const degrees = (Math.atan2((lon2 - lon1) * scale, lat2 - lat1) * 180) / Math.PI;
  return COMPASS[Math.round((degrees + 360) / 45) % 8]!;
}

/** A link that starts directions in the maps app the device uses. */
export function directionsUrl(lat: number, lon: number, name: string, userAgent = navigator.userAgent): string {
  if (/Android/.test(userAgent)) return `geo:0,0?q=${lat},${lon}(${encodeURIComponent(name)})`;
  if (/iPhone|iPad|Macintosh/.test(userAgent)) return `https://maps.apple.com/?daddr=${lat},${lon}`;
  return `https://www.openstreetmap.org/directions?to=${lat}%2C${lon}`;
}

/** Where the device was at one moment. `time` is in Unix milliseconds and `speed` in metres per second. */
export interface Fix {
  at: LonLat;
  time: number;
  speed: number | null;
}

const KEEP_MS = 180_000;
/** Fixes further than this in time from a photo say nothing about where it was taken */
const CLOSE_MS = 60_000;
/** How far the device may have gone between a fix and a photo */
const DRIFT_M = 150;
/** About 9 miles an hour: faster than people walk */
const DRIVING = 4;

/** Add a fix, and drop those of more than a few minutes ago. */
export function remember(trail: readonly Fix[], fix: Fix): Fix[] {
  return [...trail.filter((f) => fix.time - f.time < KEEP_MS), fix];
}

/**
 * Where the device was at a time, or null when that is not known closely enough. The trail has a gap while the camera is
 * open, and a car goes far in that time, so this looks at the fixes on both sides of it.
 */
export function whereAt(trail: readonly Fix[], time: number): LonLat | null {
  const before = trail.filter((f) => f.time <= time && time - f.time <= CLOSE_MS).at(-1);
  const after = trail.find((f) => f.time > time && f.time - time <= CLOSE_MS);
  if (before && after) {
    const share = (time - before.time) / (after.time - before.time);
    return [before.at[0] + (after.at[0] - before.at[0]) * share, before.at[1] + (after.at[1] - before.at[1]) * share];
  }
  const only = before ?? after;
  if (!only) return null;
  // With no speed known, it might have been the speed of a car.
  return ((only.speed ?? 20) * Math.abs(only.time - time)) / 1000 <= DRIFT_M ? only.at : null;
}

/** Whether the device is going faster than someone on foot. Not every phone gives a speed, so the last two places count as well. */
export function isDriving(trail: readonly Fix[], now: number): boolean {
  const last = trail.at(-1);
  if (!last || now - last.time > 20_000) return false;
  if (last.speed !== null) return last.speed > DRIVING;
  const before = [...trail].reverse().find((f) => last.time - f.time >= 4000);
  return before !== undefined && distanceM(before.at, last.at) / ((last.time - before.time) / 1000) > DRIVING;
}
