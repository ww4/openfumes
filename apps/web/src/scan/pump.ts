import { parseMills, type Fuel } from '@openfumes/protocol';
import { ABS_MAX_MILLS, ABS_MIN_MILLS } from '@openfumes/scoring';
import { plain } from './layout.js';
import { fuelIn, OTHER } from './fuels.js';
import type { Box, TextPiece } from './ocr.js';

export interface PumpPrice {
  fuel: Fuel;
  mills: number;
  /** False when the display was hard to read */
  sure: boolean;
}

const SURE = 0.8;
const OCTANES: Record<string, Fuel | typeof OTHER> = { 87: 'regular', 88: 'unl88', 89: 'midgrade', 90: OTHER, 91: 'premium', 92: 'premium', 93: 'premium', 94: 'premium' };
/** In the mountain states regular is 85 or 86 octane, and 87 is the middle one */
const HIGH_OCTANES: typeof OCTANES = { ...OCTANES, 85: 'regular', 86: 'regular', 87: 'midgrade', 88: 'midgrade' };

/**
 * The price of each fuel on a photo of a pump. Every price goes with the nearest name of a fuel above, below or beside
 * it. A fuel that seems to have two prices is left out, because only a person can tell which is the right one.
 */
export function readPump(pieces: readonly TextPiece[]): PumpPrice[] {
  const texts = pieces.map((piece) => ({ piece, text: plain(piece.text) }));
  const octanes = texts.some(({ text }) => /^8[56]$/.test(text)) ? HIGH_OCTANES : OCTANES;
  const prices = texts.flatMap(({ piece, text }) => {
    const mills = priceIn(text);
    return mills === null ? [] : [{ piece, mills }];
  });
  const names = texts.flatMap(({ piece, text }) => {
    // The totals of a sale look like prices: 9.812 gallons, or $ 4.00.
    const fuel = /^(THIS )?(SALE|GALLONS?)\b/i.test(text) ? OTHER : fuelIn(text);
    return fuel ? [{ piece, fuel, weight: 1 }] : [];
  });
  // The words say more than the number on the button, which also stands further away.
  const numbers = texts.flatMap(({ piece, text }) => (octanes[text] ? [{ piece, fuel: octanes[text], weight: 3 }] : []));

  const found = new Map<Fuel, PumpPrice[]>();
  for (const { piece, mills } of prices) {
    let best: { fuel: Fuel | typeof OTHER; far: number } | null = null;
    for (const name of [...names, ...numbers]) {
      const far = distance(piece, name.piece) * name.weight;
      if (far < (best?.far ?? Infinity)) best = { fuel: name.fuel, far };
    }
    if (!best || best.fuel === OTHER) continue;
    found.set(best.fuel, [...(found.get(best.fuel) ?? []), { fuel: best.fuel, mills, sure: piece.score >= SURE }]);
  }
  return [...found.values()].flatMap((options) => (options.every((o) => o.mills === options[0]!.mills) ? [options[0]!] : []));
}

/** A pump price is one digit of dollars and three of cents. Displays often lose their point. */
function priceIn(text: string): number | null {
  const match = /^\$? ?(\d)[.,:]? ?(\d\d) ?(\d)$/.exec(text);
  const mills = match ? parseMills(`${match[1]}.${match[2]}${match[3]}`) : null;
  return mills !== null && mills >= ABS_MIN_MILLS && mills <= ABS_MAX_MILLS ? mills : null;
}

/** How far a name is from a price in the same column or the same row, or Infinity in neither. */
export function distance(price: Box, name: Box): number {
  // A photo taken at an angle has slanting rows and columns.
  const [dx, dy] = [name.x - price.x, name.y - price.y];
  const u = Math.abs(dx * Math.cos(price.angle) + dy * Math.sin(price.angle));
  const v = Math.abs(dy * Math.cos(price.angle) - dx * Math.sin(price.angle));
  const [besideBy, aboveBy] = [u - (price.width + name.width) / 2, v - (price.height + name.height) / 2];
  if (besideBy < 0) return Math.max(0, aboveBy);
  return aboveBy < -0.25 * price.height ? besideBy : Infinity;
}
