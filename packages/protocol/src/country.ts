import type { Event } from 'nostr-tools/pure';
import { fail, one } from './tags.js';

/**
 * How each country prices fuel. Everything about a price follows from the country its station is in: nobody picks a
 * currency or a unit. Amounts are thousandths of a dollar (mills) for one unit everywhere, so 1.599 Canadian dollars a
 * litre is 1599, which a sign there shows as 159.9 cents.
 */
export const COUNTRIES = {
  US: {
    name: 'the United States', currency: 'USD', unit: 'gal', distance: 'mi',
    /** Every pump price ends in nine tenths of a cent, so nobody types it and it is shown whatever was reported */
    finalNine: true,
  },
  CA: { name: 'Canada', currency: 'CAD', unit: 'l', distance: 'km', finalNine: false },
} as const;

export type Country = keyof typeof COUNTRIES;
export type Currency = (typeof COUNTRIES)[Country]['currency'];
export type FuelUnit = (typeof COUNTRIES)[Country]['unit'];

/** What a price is in, such as US dollars per gallon */
export interface PriceUnits {
  currency: Currency;
  unit: FuelUnit;
}

export const isCountry = (s: string | undefined): s is Country => s !== undefined && Object.hasOwn(COUNTRIES, s);

/** The country of a station, or of anything else that says it only when it is not the United States. */
export const countryOf = (place: { country?: Country | undefined } | null | undefined): Country => place?.country ?? 'US';

/** What prices in a country are in */
export function unitsIn(country: Country): PriceUnits {
  const { currency, unit } = COUNTRIES[country];
  return { currency, unit };
}

/** A country whose prices are in these units, or null when there is none, as with US dollars per litre. The first, once more than one uses them. */
export function countryPricedIn({ currency, unit }: { currency?: string | undefined; unit?: string | undefined }): Country | null {
  return (Object.keys(COUNTRIES) as Country[]).find((c) => COUNTRIES[c].currency === currency && COUNTRIES[c].unit === unit) ?? null;
}

export const unitTags = ({ currency, unit }: PriceUnits): string[][] => [['currency', currency], ['unit', unit]];

/** The `currency` and `unit` tags, which must be a pair that some country uses. */
export function readUnits(event: Event): PriceUnits {
  const [currency, unit] = [one(event, 'currency'), one(event, 'unit')];
  const country = countryPricedIn({ currency, unit }) ?? fail(`no prices are in ${currency} per ${unit}`);
  return unitsIn(country);
}
