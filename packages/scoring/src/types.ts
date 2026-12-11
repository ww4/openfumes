import type { Fuel, NameEvidence, StationId } from '@openfumes/protocol';

export interface Station {
  id: StationId;
  name: string;
  brand: string | null;
  lat: number;
  lon: number;
  /** EIA petroleum district, such as `PADD2` */
  region: string;
}

/** One person's word for what a station is called. */
export interface NameVote {
  pubkey: string;
  name: string;
  /** Votes with the same key are for the same name */
  key: string;
  evidence: NameEvidence;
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
