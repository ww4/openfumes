import type { Fuel } from '@openfumes/protocol';

/** Sold at the pump, but not something that prices are kept for, such as gasoline without ethanol */
export const OTHER = 'other';

const WORDS: [RegExp, Fuel | typeof OTHER][] = [
  [/\bRACING\b/, OTHER],
  [/\bREC ?-?9\d|RECREATION|NON.?ETH|ETHANOL.?FREE|NO ETHANOL|\bE0\b|\bCLEAR\b|PURE GAS/, 'ethanol_free'],
  [/KEROSENE|\bK-?1\b/, 'kerosene'],
  // A tank swap is priced per tank, never per gallon.
  [/EXCHANGE|\bSWAP\b|BLUE ?RHINO|AMERIGAS|\bTANKS?\b/, OTHER],
  [/PROPANE|\bLP ?GAS\b/, 'propane'],
  [/\bDEF\b|EXHAUST|ADBLUE/, 'def'], // before diesel, which is in its full name
  [/\bOFF.?(ROAD|HWY|HIGHWAY)\b|\bDYED\b|\bRED DIESEL|\b(FARM|AG) DIESEL|NON.?HIGHWAY/, 'taxfree_diesel'],
  [/\bE-?85\b|FLEX.?FUEL/, 'e85'],
  [/\bUNL? ?-?88\b|UNLEADED 88|\bE-?15\b/, 'unl88'],
  [/DIESE|\bDSL\b|\bULSD\b/, 'diesel'],
  [/PREM|SUPER|\bSUPR?\b|V-?POWER|SUPREME|\bULTIMATE\b/, 'premium'],
  [/\bMID|\bPLUS\b|\bPLU\b|SPECIAL/, 'midgrade'],
  [/REGULA|\bREG\b|UNLEAD|\bUNL(D|EAD)?\b/, 'regular'],
];

/** The fuel that some words name, `other` for one that is not tracked, or null when they name none. */
export function fuelIn(text: string): Fuel | typeof OTHER | null {
  const upper = text.toUpperCase();
  return WORDS.find(([words]) => words.test(upper))?.[1] ?? null;
}
