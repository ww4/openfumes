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
