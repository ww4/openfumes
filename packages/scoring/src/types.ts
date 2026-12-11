import type { Facilities, Fuel, NameEvidence, StationId } from '@openfumes/protocol';

export interface Station {
  id: StationId;
  name: string;
  brand: string | null;
  lat: number;
  lon: number;
  /** EIA petroleum district, such as `PADD2` */
  region: string;
  /** What OpenStreetMap says the place has, counting its truck pumps and the rest of the truck stop */
  facilities?: Facilities;
  /** Where trucks fill up, when that is apart from the pumps for cars */
  truckPumps?: { lat: number; lon: number };
  /** How high a vehicle can be to fit under the roof, in inches. Over the truck pumps when those are apart. */
  clearanceIn?: number;
  /** Set when these are only some of the pumps of another station, which then stands for both */
  partOf?: StationId;
  phone?: string;
  /** Opening hours as OpenStreetMap writes them: https://wiki.openstreetmap.org/wiki/Key:opening_hours */
  hours?: string;
  /** Street and town, such as `100 Main Street, Springfield` */
  address?: string;
}

/** One person's word for what a station is called. */
export interface NameVote {
  pubkey: string;
  name: string;
  /** Votes with the same key are for the same name */
  key: string;
  evidence: NameEvidence;
  forOsm: boolean;
  reportId: string;
}

/** The reference price in mills in effect at a time, or null if there is none. */
export type ReferenceLookup = (region: string, fuel: Fuel, at: number) => number | null;

export interface ScoringContext {
  stations: ReadonlyMap<StationId, Station>;
  reference: ReferenceLookup;
  scorerPubkey: string;
}

export type Rejection = 'unknown_station' | 'future' | 'too_old' | 'out_of_band' | 'throttled' | 'pass_used';
export type Freshness = 'fresh' | 'aging' | 'stale' | 'expired';
