import { FUELS, type Facility, type Fuel } from '@openfumes/protocol';

const TRUCKS: readonly Facility[] = ['trucks'];
const ANYTHING: readonly Facility[] = [];
const TRUCK_FUELS: readonly Fuel[] = ['diesel', 'def', ...FUELS.filter((f) => f !== 'diesel' && f !== 'def')];

/** What to ask the server for: in truck mode, only stations known to have room for semis. The same list each time, so that nothing loads twice. */
export const hasOf = (trucks: boolean): readonly Facility[] => (trucks ? TRUCKS : ANYTHING);

/** The order to list fuels in. Truck drivers want diesel and DEF first. */
export const fuelOrder = (trucks: boolean): readonly Fuel[] => (trucks ? TRUCK_FUELS : FUELS);
