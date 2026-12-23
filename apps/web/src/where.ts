import type { Country } from '@openfumes/protocol';

/** Canada's time zones. No American place uses them, and phones set theirs by where they are. */
const CANADIAN_ZONES = new Set([
  'St_Johns', 'Halifax', 'Glace_Bay', 'Moncton', 'Goose_Bay', 'Blanc-Sablon', 'Montreal', 'Toronto', 'Nipigon', 'Thunder_Bay', 'Atikokan', 'Coral_Harbour',
  'Iqaluit', 'Pangnirtung', 'Winnipeg', 'Rainy_River', 'Resolute', 'Rankin_Inlet', 'Regina', 'Swift_Current', 'Edmonton', 'Cambridge_Bay', 'Yellowknife',
  'Inuvik', 'Creston', 'Dawson_Creek', 'Fort_Nelson', 'Vancouver', 'Whitehorse', 'Dawson',
].map((city) => `America/${city}`));

/**
 * The country the device is probably in, going by its clock. For what to show before any station or location is known, such
 * as where the map opens and whether distances are in miles. Nothing is asked or sent.
 */
export function deviceCountry(zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone): Country {
  return zone !== undefined && (CANADIAN_ZONES.has(zone) || zone.startsWith('Canada/')) ? 'CA' : 'US';
}

/** How far the app looks around someone, and to the sides of a route, in the units of where they are */
export const reach = (country: Country = deviceCountry()) =>
  (country === 'CA' ? { around: '40 km', beside: '2 km' } : { around: '25 miles', beside: '1.2 miles' });

type Box = [west: number, south: number, east: number, north: number];
const COUNTRY_BOX: Record<Country, Box> = { US: [-125, 24, -66, 50], CA: [-128, 42, -53, 58] };
/** The part of Canada that goes by each clock and where nearly everyone there lives. All of Canada is too wide for a phone. */
const ZONE_BOX: Record<string, Box> = {
  'America/Vancouver': [-128.5, 48, -114, 55.5], 'America/Edmonton': [-120, 49, -110, 56], 'America/Regina': [-110, 49, -101.4, 54.5],
  'America/Winnipeg': [-101.5, 49, -94.5, 53], 'America/Toronto': [-83.5, 41.7, -70, 48], 'America/Montreal': [-83.5, 41.7, -70, 48],
  'America/Halifax': [-66.5, 43.3, -59.7, 47.2], 'America/Moncton': [-69.1, 44.5, -63.7, 48.1], 'America/St_Johns': [-59.5, 46.5, -52.5, 51.7],
};

/** Where the map opens when it has nowhere better to look */
export function openingBox(zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone): Box {
  return (zone !== undefined && ZONE_BOX[zone]) || COUNTRY_BOX[deviceCountry(zone)];
}
