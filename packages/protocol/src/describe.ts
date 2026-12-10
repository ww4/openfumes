import type { Fuel, PriceLine } from './types.js';

export const FUEL_NAMES: Record<Fuel, string> = {
  regular: 'Regular', midgrade: 'Midgrade', premium: 'Premium', diesel: 'Diesel', e85: 'E85', unl88: 'UNL88',
};

/** A pump price for plain text, such as `$3.21⁹`. US prices end in nine tenths of a cent, whatever was reported. */
export function pumpPrice(mills: number): string {
  return `$${(Math.floor(mills / 10) / 100).toFixed(2)}⁹`;
}

/** One reported price in words, such as `Diesel $5.09⁹ cash`. */
export function describePrice({ fuel, mills, payment }: PriceLine): string {
  return `${FUEL_NAMES[fuel]} ${pumpPrice(mills)}${payment === 'cash' ? ' cash' : ''}`;
}
