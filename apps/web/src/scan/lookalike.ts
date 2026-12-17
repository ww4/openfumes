import { ABS_MAX_MILLS, ABS_MIN_MILLS } from '@openfumes/scoring';

/**
 * Digits that a display can turn into one another. On an LED or LCD display a dark segment or dot makes a 4 of a 9,
 * a 0 or a 6 of an 8, a 1 of a 7. The likeliest come first.
 */
const LOOKALIKES: Record<string, string> = {
  0: '869', 1: '74', 2: '78', 3: '895', 4: '91', 5: '693', 6: '850', 7: '12', 8: '06935', 9: '48350',
};

/**
 * The prices that a price could be with one digit read wrong, likeliest first. Only the first `digits` digits are
 * tried: a sign's last digit is the raised 9, which is never read.
 */
export function lookalikes(mills: number, digits = 4): number[] {
  // A swapped first digit can make 8.489 into 0.489, which no pump shows.
  const text = String(mills).padStart(4, '0');
  const found: number[] = [];
  for (let rank = 0; rank < 5; rank++) {
    for (let at = 0; at < Math.min(digits, text.length); at++) {
      const instead = LOOKALIKES[text[at]!]?.[rank];
      const other = instead === undefined ? NaN : Number(text.slice(0, at) + instead + text.slice(at + 1));
      if (other >= ABS_MIN_MILLS && other <= ABS_MAX_MILLS) found.push(other);
    }
  }
  return found;
}

/** The likeliest price that a misread one could be and that passes `fits`, or null when there is none. */
export function likelyInstead(mills: number, fits: (mills: number) => boolean, digits = 4): number | null {
  return lookalikes(mills, digits).find(fits) ?? null;
}
