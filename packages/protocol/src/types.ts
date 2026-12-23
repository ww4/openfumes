import type { ChargerId } from './charger.js';
import type { Speed } from './chargeReport.js';
import type { PriceUnits } from './country.js';
import type { Pass } from './pass.js';

/**
 * What prices are kept for. DEF, diesel exhaust fluid, is not a fuel, but trucks fill up with it at the same pumps.
 * `taxfree_diesel` is off-road diesel: dyed red and sold without road tax, for farm equipment and machines that stay off
 * public roads. `propane` is the price to fill a tank, per gallon or litre, never the price to swap one. New names follow the `fuel:*`
 * keys of OpenStreetMap; `def` and `unl88` came first and stay.
 */
export const FUELS = ['regular', 'midgrade', 'premium', 'diesel', 'def', 'taxfree_diesel', 'ethanol_free', 'e85', 'unl88', 'kerosene', 'propane'] as const;
export type Fuel = (typeof FUELS)[number];
export type Payment = 'credit' | 'cash';
/**
 * `osm:node/123`, `osm:way/123` or `osm:relation/123` for a station in OpenStreetMap. A truck stop that only a chain's own
 * store list has is `atp:<list>/<store>`, after the list's name in All The Places (https://www.alltheplaces.xyz), such as
 * `atp:loves_us/382`, until OpenStreetMap has it.
 */
export type StationId = string;

/** How a price was read: off a receipt for buying at that price, a photo of the pump, or a photo of the station's sign. Strongest first. */
export const PRICE_EVIDENCE = ['receipt', 'photo', 'sign'] as const;
export type PriceEvidence = (typeof PRICE_EVIDENCE)[number];

export interface PriceLine {
  fuel: Fuel;
  /** Thousandths of a dollar for one gallon or litre. The report or station it belongs to says which, and which dollar. */
  mills: number;
  payment: Payment;
  /** Left out when the person typed the price */
  evidence?: PriceEvidence;
  /** With a receipt, what the pump showed for the same fuel */
  pumpMills?: number;
}

export interface Report extends PriceUnits {
  id: string;
  pubkey: string;
  createdAt: number;
  stationId: StationId;
  geohash: string;
  observedAt: number;
  prices: PriceLine[];
  /** Only in an anonymous report, whose key is used once. Whether it is genuine is for the caller to check. */
  pass?: Pass;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function isFuel(s: string | undefined): s is Fuel {
  return (FUELS as readonly (string | undefined)[]).includes(s);
}

export function isStationId(s: string): s is StationId {
  return /^osm:(node|way|relation)\/[1-9][0-9]*$/.test(s) || isChainStationId(s);
}

/** A truck stop from a chain's store list that OpenStreetMap does not have yet */
export function isChainStationId(s: string): boolean {
  return /^atp:[a-z0-9_]{1,64}\/[A-Za-z0-9._-]{1,64}$/.test(s);
}

export type PriceStatus = 'reported' | 'confirmed';

export interface CurrentPrice extends PriceLine {
  observedAt: number;
  createdAt: number;
  reportId: string;
  reporter: string;
  status: PriceStatus;
  /** Sent with a one-time pass */
  anonymous?: boolean;
}

/** A pump that showed one price and charged another */
export interface PumpMismatch {
  fuel: Fuel;
  payment: Payment;
  /** What the pump showed */
  pumpMills: number;
  /** What the receipt said */
  paidMills: number;
  /** When it was last seen */
  observedAt: number;
  /** How many people have reported it */
  people: number;
}

export interface StationState extends PriceUnits {
  stationId: StationId;
  geohash: string;
  prices: CurrentPrice[];
  pumps: PumpMismatch[];
}

export const AWARD_REASONS = ['price_change', 'confirmation', 'confirmed_bonus'] as const;
export type AwardReason = (typeof AWARD_REASONS)[number];

export interface PointsAward {
  pubkey: string;
  reportId: string;
  stationId: StationId;
  fuel: Fuel;
  payment: Payment;
  points: number;
  reason: AwardReason;
}

export const NAME_AWARD_REASONS = ['station_name', 'name_confirmation'] as const;

/** Points for naming a station that had no name. `reportId` is the name report. */
export interface NameAward {
  pubkey: string;
  reportId: string;
  stationId: StationId;
  points: number;
  reason: (typeof NAME_AWARD_REASONS)[number];
}

/** Points for reporting what charging costs. `reportId` is the report. */
export interface ChargePoints {
  pubkey: string;
  reportId: string;
  chargerId: ChargerId;
  speed: Speed;
  points: number;
  reason: AwardReason;
}
