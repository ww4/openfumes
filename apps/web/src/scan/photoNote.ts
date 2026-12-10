import type { LonLat } from '@openfumes/scorer/views';

/** What a camera wrote into a photo: when it was taken, in Unix seconds, and where. Phones often leave out the place. */
export interface PhotoNote {
  takenAt: number | null;
  at: LonLat | null;
}

const NOTHING: PhotoNote = { takenAt: null, at: null };
const ORIGINAL_TIME = 0x9003;
const ORIGINAL_ZONE = 0x9011;
const EXIF = 0x8769;
const GPS = 0x8825;
const [LAT_REF, LAT, LON_REF, LON] = [1, 2, 3, 4];

/** Read the note in a JPEG file. */
export function photoNote(file: ArrayBuffer): PhotoNote {
  try {
    return findNote(new DataView(file));
  } catch (error) {
    if (error instanceof RangeError) return NOTHING; // cut short or damaged
    throw error;
  }
}

function findNote(view: DataView): PhotoNote {
  if (view.getUint16(0) !== 0xffd8) return NOTHING;
  for (let at = 2; view.getUint8(at) === 0xff; at += 2 + view.getUint16(at + 2)) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xda) return NOTHING; // the picture itself starts
    if (marker === 0xe1 && view.getUint32(at + 4) === 0x45786966) return readNote(view, at + 10);
  }
  return NOTHING;
}

function readNote(view: DataView, base: number): PhotoNote {
  const little = view.getUint16(base) === 0x4949;
  const entry = (folder: number, wanted: number): number | null => {
    const count = view.getUint16(base + folder, little);
    for (let i = 0; i < count; i++) {
      const at = base + folder + 2 + i * 12;
      if (view.getUint16(at, little) === wanted) return at;
    }
    return null;
  };
  const text = (at: number | null): string => {
    if (at === null) return '';
    const length = Math.min(40, view.getUint32(at + 4, little));
    const from = length > 4 ? base + view.getUint32(at + 8, little) : at + 8;
    return Array.from({ length }, (_, i) => String.fromCharCode(view.getUint8(from + i))).join('');
  };
  /** Degrees, minutes and seconds, each a fraction */
  const degrees = (at: number | null): number => {
    if (at === null) return NaN;
    const from = base + view.getUint32(at + 8, little);
    const part = (i: number) => view.getUint32(from + i * 8, little) / view.getUint32(from + i * 8 + 4, little);
    return part(0) + part(1) / 60 + part(2) / 3600;
  };
  const start = view.getUint32(base + 4, little);
  const folder = (tag: number): number | null => {
    const pointer = entry(start, tag);
    return pointer === null ? null : view.getUint32(pointer + 8, little);
  };

  const exif = folder(EXIF);
  const gps = folder(GPS);
  let at: LonLat | null = null;
  if (gps !== null) {
    const lat = degrees(entry(gps, LAT!)) * (text(entry(gps, LAT_REF!)).startsWith('S') ? -1 : 1);
    const lon = degrees(entry(gps, LON!)) * (text(entry(gps, LON_REF!)).startsWith('W') ? -1 : 1);
    // A place that was blanked out is all zeros.
    if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) at = [lon, lat];
  }
  return { takenAt: exif === null ? null : timeOf(text(entry(exif, ORIGINAL_TIME)), text(entry(exif, ORIGINAL_ZONE))), at };
}

function timeOf(local: string, zone: string): number | null {
  const match = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(local);
  if (!match) return null;
  // Without a zone, the photo is taken to be from the zone the phone is in now.
  const time = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}${/^[+-]\d\d:\d\d/.exec(zone)?.[0] ?? ''}`);
  return Number.isFinite(time) ? Math.floor(time / 1000) : null;
}
