import { photoNote } from './photoNote.js';

/** A JPEG file with nothing but the camera's note in it */
function jpeg({ time = '2026:12:10 08:15:20', zone = '-05:00', lat = [38, 12, 36], lon = [89, 30, 0] } = {}): ArrayBuffer {
  const note = new DataView(new ArrayBuffer(300));
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    note.setUint16(at, tag);
    note.setUint16(at + 2, type);
    note.setUint32(at + 4, count);
    note.setUint32(at + 8, value);
  };
  const text = (at: number, s: string) => [...s].forEach((c, i) => note.setUint8(at + i, c.charCodeAt(0)));
  const fractions = (at: number, parts: number[]) => parts.forEach((p, i) => {
    note.setUint32(at + i * 8, p * 100);
    note.setUint32(at + i * 8 + 4, 100);
  });
  note.setUint16(0, 0x4d4d);
  note.setUint32(4, 8);
  note.setUint16(8, 2);
  entry(10, 0x8769, 4, 1, 40);
  entry(22, 0x8825, 4, 1, 120);
  note.setUint16(40, 2);
  entry(42, 0x9003, 2, 20, 70);
  entry(54, 0x9011, 2, 7, 100);
  text(70, time);
  text(100, zone);
  note.setUint16(120, 4);
  entry(122, 1, 2, 2, 0x4e000000); // N
  entry(134, 2, 5, 3, 180);
  entry(146, 3, 2, 2, 0x57000000); // W
  entry(158, 4, 5, 3, 210);
  fractions(180, lat);
  fractions(210, lon);
  const head = [0xff, 0xd8, 0xff, 0xe1, 1, 52, 0x45, 0x78, 0x69, 0x66, 0, 0];
  return new Uint8Array([...head, ...new Uint8Array(note.buffer)]).buffer;
}

test('says when and where a photo was taken', () => {
  expect(photoNote(jpeg())).toEqual({ takenAt: Date.UTC(2026, 11, 10, 13, 15, 20) / 1000, at: [expect.closeTo(-89.5), expect.closeTo(38.21)] });
});

test('a place that the phone blanked out is no place', () => {
  expect(photoNote(jpeg({ lat: [0, 0, 0], lon: [0, 0, 0] })).at).toBeNull();
});

test('nothing is known without a note, or with a damaged one', () => {
  const nothing = { takenAt: null, at: null };
  expect(photoNote(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 0]).buffer)).toEqual(nothing);
  expect(photoNote(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toEqual(nothing);
  expect(photoNote(jpeg().slice(0, 90))).toEqual(nothing);
});
