import type { Country } from '@openfumes/protocol';

// EIA petroleum districts, checked against EIA's glossary on 2026-12-09:
// https://www.eia.gov/tools/glossary/index.php?id=petroleum%20administration%20for%20defense%20district
const REGIONS = {
  PADD1A: ['CT', 'ME', 'MA', 'NH', 'RI', 'VT'],
  PADD1B: ['DE', 'DC', 'MD', 'NJ', 'NY', 'PA'],
  PADD1C: ['FL', 'GA', 'NC', 'SC', 'VA', 'WV'],
  PADD2: ['IL', 'IN', 'IA', 'KS', 'KY', 'MI', 'MN', 'MO', 'NE', 'ND', 'OH', 'OK', 'SD', 'TN', 'WI'],
  PADD3: ['AL', 'AR', 'LA', 'MS', 'NM', 'TX'],
  PADD4: ['CO', 'ID', 'MT', 'UT', 'WY'],
  PADD5: ['AK', 'AZ', 'CA', 'HI', 'NV', 'OR', 'WA'],
};

/** State code to the region its stations use for reference prices. */
export const STATE_REGION: Record<string, string> = Object.fromEntries(
  Object.entries(REGIONS).flatMap(([region, states]) => states.map((state) => [state, region])),
);

const PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];

/**
 * The parts each country is divided in, by their ISO 3166-2 code, with the region that gives stations there their reference
 * prices. In Canada that is the province itself, such as `CA-QC`, which is never the region of an American price.
 */
export const PARTS: Record<Country, Record<string, string>> = {
  US: Object.fromEntries(Object.entries(STATE_REGION).map(([state, region]) => [`US-${state}`, region])),
  CA: Object.fromEntries(PROVINCES.map((p) => [`CA-${p}`, `CA-${p}`])),
};
