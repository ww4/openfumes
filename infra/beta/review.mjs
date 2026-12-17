import { crc32 } from 'node:zlib';

// Photos that testers sent when the app read one wrong are reviewed in batches: once enough are waiting, the person
// who runs this copy is emailed, downloads them from the admin page, and hands them on to whoever improves the reader.
// A download marks its photos reviewed, and the count starts again.

/** A batch is ready at this many photos */
export const BATCH = 10;
/** Or at fewer, once the oldest has waited this long, so that it is reviewed before it is deleted at 90 days */
export const FEW = 3;
export const OLDEST_MS = 60 * 24 * 3_600_000;

/** The photos not reviewed yet, oldest first. `reviewed` holds lines of `{ ids }`. */
export function waitingPhotos(photos, reviewed) {
  const done = new Set(reviewed.flatMap((r) => (Array.isArray(r.ids) ? r.ids : [])));
  return photos.filter((p) => !done.has(p.id)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Whether the photos waiting are enough for a review */
export function reviewDue(waiting, now = Date.now()) {
  if (waiting.length >= BATCH) return true;
  return waiting.length >= FEW && now - Date.parse(waiting[0].at) >= OLDEST_MS;
}

/**
 * A zip archive of files, stored without compression: photos are compressed already, and every phone and computer can
 * open a zip. `files` are `{ name, data }`.
 */
export function zip(files, date = new Date()) {
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const path = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(day, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, path, data);
    central.push(entry, path);
    offset += local.length + path.length + data.length;
  }
  const size = central.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}
