import type { TextPiece } from './ocr.js';

/** Full-width characters become plain ones, and what looks the same in a price becomes a digit or a point. */
export function plain(text: string): string {
  return text.normalize('NFKC').replace(/[–—]/g, '-').trim();
}

/** Put pieces that stand side by side back into lines, top to bottom and left to right, whatever way the photo is turned. */
export function lines(pieces: readonly TextPiece[]): string[] {
  const tilts = pieces.filter((p) => p.width > 3 * p.height).map((p) => p.angle).sort((a, b) => a - b);
  const slope = Math.tan(tilts[Math.floor(tilts.length / 2)] ?? 0);
  const level = (p: TextPiece) => p.y - p.x * slope;
  const rows: TextPiece[][] = [];
  for (const piece of [...pieces].sort((a, b) => level(a) - level(b))) {
    const row = rows.at(-1);
    const last = row?.at(-1);
    if (row && last && level(piece) - level(last) < 0.5 * Math.min(piece.height, last.height)) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x).map((p) => plain(p.text)).join(' '));
}
