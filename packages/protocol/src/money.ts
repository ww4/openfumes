/** Parse a decimal string of dollars, of either country, into mills, or null if it is not a plain amount with up to three decimals. */
export function parseMills(s: string): number | null {
  const match = /^([0-9]{1,9})(?:\.([0-9]{1,3}))?$/.exec(s);
  if (!match) return null;
  return Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
}

export function formatMills(mills: number): string {
  return `${Math.floor(mills / 1000)}.${String(mills % 1000).padStart(3, '0')}`;
}
