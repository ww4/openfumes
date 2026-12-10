import { CHARGE_BANDS, isPlausible } from '@openfumes/scoring';
import { parseMills, type ChargeCost, type Charger, type ChargePrice, type CostUnit, type Port } from '@openfumes/protocol';
import type { ChargerView } from '@openfumes/scorer/views';

/** Thousandths of a dollar as cents, such as `48¢` or `25.5¢`, or as dollars from a dollar up. */
function money(mills: number): string {
  if (mills >= 1000) return `$${(mills / 1000).toFixed(mills % 1000 === 0 ? 0 : 2)}`;
  return `${mills / 10}¢`;
}

/** A charging price short enough for the map. Null when it only makes sense in the operator's words. */
export function shortChargePrice({ free, perKwh, perHour }: ChargePrice): string | null {
  if (free) return 'Free';
  if (perKwh !== null) return money(perKwh);
  return perHour === null ? null : `${money(perHour)}/hr`;
}

/** The same for a list, with its unit. */
export function chargePriceLabel(price: ChargePrice): string | null {
  const short = shortChargePrice(price);
  return price.perKwh !== null && !price.free ? `${short}/kWh` : short;
}

/** The charger's fastest port. */
export function strongest({ ports }: Pick<Charger, 'ports'>): Port {
  return ports[0]!; // the import sorts them, and leaves out chargers without any
}

/** How fast a port charges, in words. */
export function powerLabel({ kw, fast }: Pick<Port, 'kw' | 'fast'>): string {
  if (kw === null) return fast ? 'Fast' : 'Slow';
  return `${Math.round(kw)} kW${fast ? ' fast' : ''}`;
}

const PER: Record<CostUnit, string> = { kwh: '/kWh', minute: '/min', hour: '/hr' };

/** A price from a driver, short enough for the map. A plus sign says there is a fee on top. */
export function shortCost(cost: ChargeCost): string {
  if (cost.unit === 'free') return 'Free';
  return `${money(cost.mills)}${cost.unit === 'kwh' ? '' : PER[cost.unit]}${cost.session > 0 ? '+' : ''}`;
}

/** The same in full, such as `48¢/kWh + $1 to start`. */
export function costLabel(cost: ChargeCost): string {
  if (cost.unit === 'free') return 'Free';
  return `${money(cost.mills)}${PER[cost.unit]}${cost.session > 0 ? ` + ${money(cost.session)} to start` : ''}`;
}

/** The driver's price to show for a charger: for its fastest ports if there is one, and none that has expired. */
export function bestCost({ reported }: Pick<ChargerView, 'reported'>): ChargerView['reported'][number] | undefined {
  const current = reported.filter((r) => r.freshness !== 'expired');
  return current.find((r) => r.speed === 'fast') ?? current[0];
}

/**
 * Read an amount as people type it: `0.48`, `.48`, `$0.48` or `48¢`. A whole number too high to be dollars, such as
 * `48` per kWh, is taken as cents. Null when it is not an amount.
 */
export function readAmount(text: string, highest: number): number | null {
  const clean = text.replace(/[$\s]/g, '').replace(/^\./, '0.');
  const cents = /^(\d{1,3}(?:\.\d)?)(¢|c)$/i.exec(clean);
  if (cents) return Math.round(Number(cents[1]) * 10) || null;
  const mills = parseMills(clean.replace(/\.$/, ''));
  if (mills === null || mills === 0) return null;
  return mills > highest && /^\d+$/.test(clean) ? mills / 100 : mills;
}

/** Turn what was typed into a price, or say what is wrong with it. */
export function readCost(unit: CostUnit | 'free', amount: string, fee: string): { cost: ChargeCost } | { problem: string } {
  if (unit === 'free') return { cost: { unit } };
  const mills = readAmount(amount, CHARGE_BANDS[unit][1]);
  if (mills === null) return { problem: 'Enter a price like 0.48.' };
  const session = fee.trim() ? readAmount(fee, Infinity) : 0;
  if (session === null) return { problem: 'Enter the starting fee like 1.00, or leave it empty.' };
  const cost: ChargeCost = { unit, mills, session };
  return isPlausible(cost) ? { cost } : { problem: `${costLabel(cost)} does not look right. Check the price.` };
}
