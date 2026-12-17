import { FUELS, type Facility, type Fuel } from '@openfumes/protocol';

const TRUCKS: readonly Facility[] = ['trucks'];
const ANYTHING: readonly Facility[] = [];
const TRUCK_FUELS: readonly Fuel[] = ['diesel', 'def', ...FUELS.filter((f) => f !== 'diesel' && f !== 'def')];

/** The facility that says whether a station sells a fuel. Every fuel has one, of the same name. */
export const facilityOf = (fuel: Fuel): Facility => fuel;

/** What nearly every station sells. These are asked for unless the station is marked as not selling them. */
const USUAL: readonly Fuel[] = ['regular', 'midgrade', 'premium', 'diesel'];

/**
 * Whether a fuel's price is asked for here. The usual ones unless someone says they are not sold, others only once
 * OpenStreetMap, drivers who agree, or one driver says they are.
 */
export function isSold(station: { facilities?: Partial<Record<Facility, boolean>>; facilitySuggestions?: { facility: Facility; has: boolean }[] }, fuel: Fuel): boolean {
  const known = station.facilities?.[fuel];
  if (known !== undefined) return known;
  const said = station.facilitySuggestions?.find((s) => s.facility === fuel)?.has;
  return said ?? USUAL.includes(fuel);
}


/**
 * What to ask the server for: in truck mode, only stations known to have room for semis, which the server also requires to
 * sell diesel unless it is known not to. DEF, showers and the rest are only shown, never filtered on. The same list each
 * time, so that nothing loads twice.
 */
export const hasOf = (trucks: boolean): readonly Facility[] => (trucks ? TRUCKS : ANYTHING);

/** The order to list fuels in. Truck drivers want diesel and DEF first. */
export const fuelOrder = (trucks: boolean): readonly Fuel[] => (trucks ? TRUCK_FUELS : FUELS);
