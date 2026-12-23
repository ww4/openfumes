import { COUNTRIES, type Country } from './country.js';
import type { Fuel, PriceLine } from './types.js';

export const FUEL_NAMES: Record<Fuel, string> = {
  regular: 'Regular', midgrade: 'Midgrade', premium: 'Premium', diesel: 'Diesel', def: 'DEF', taxfree_diesel: 'Off-road diesel',
  ethanol_free: 'Ethanol-free', e85: 'E85', unl88: 'UNL88', kerosene: 'Kerosene', propane: 'Propane',
};

/** A fuel's name inside a sentence, such as `premium` or `E85`. */
export function fuelWord(fuel: Fuel): string {
  const name = FUEL_NAMES[fuel];
  return name === name.toUpperCase() ? name : name.toLowerCase();
}

/** Cents with their tenth, the way Canadian signs show a price: `159.9`. */
export const centsWithTenth = (mills: number): string => (mills / 10).toFixed(1);

/**
 * A pump price for plain text, such as `$3.21⁹`, or `159.9¢/L` in Canada. US prices end in nine tenths of a cent, whatever
 * was reported.
 */
export function pumpPrice(mills: number, country: Country): string {
  if (!COUNTRIES[country].finalNine) return `${centsWithTenth(mills)}¢/L`;
  return `$${(Math.floor(mills / 10) / 100).toFixed(2)}⁹`;
}

/** One reported price in words, such as `Diesel $5.09⁹ cash`. */
export function describePrice({ fuel, mills, payment }: PriceLine, country: Country): string {
  return `${FUEL_NAMES[fuel]} ${pumpPrice(mills, country)}${payment === 'cash' ? ' cash' : ''}`;
}
