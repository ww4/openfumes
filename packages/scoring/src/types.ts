import type { Country, Facilities, Facility, Fuel, NameEvidence, StationId } from '@openfumes/protocol';

export interface Station {
  id: StationId;
  name: string;
  brand: string | null;
  lat: number;
  lon: number;
  /** Left out in the United States. It decides the currency and unit of every price here. */
  country?: Country;
  /**
   * Whose reference prices count here. In the US an EIA petroleum district, such as `PADD2`. Another country must have names
   * of its own, such as `CA-QC`, since a reference price is in the units of its region.
   */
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
  /**
   * Ids this station had before, oldest first. A mapper who redraws a station gives it a new id, and what drivers said
   * about the old one carries over.
   */
  was?: StationId[];
  /**
   * A chain's own store list says semi trucks fill up here (chain.ts). It is not from OpenStreetMap, and counts only where
   * OpenStreetMap says nothing about trucks and drivers have not said otherwise. A station whose id starts with `atp:` is
   * known only from such a list.
   */
  chain?: ChainListing;
  /** Where the station's chain posts its prices, for people to open. Never read by the server. */
  pricePage?: PricePage;
  /**
   * For a station OpenStreetMap has no name for: the name a store list in All The Places (CC0) gives it, and whose list
   * that is, such as `Valero`. Shown until drivers agree on a name, and never sent to OpenStreetMap.
   */
  listedAs?: { name: string; from: string };
  /**
   * For a station OpenStreetMap has no address for: the address a chain's store list (All The Places, CC0) gives, in the
   * same form, `791 10th St, Carlin`. Only for finding the station by its address; never sent to OpenStreetMap.
   */
  listedAddress?: string;
  /** When the nightly update saw OpenStreetMap change what it says about each facility, in Unix seconds */
  changed?: Partial<Record<Facility, number>>;
  /**
   * When the nightly update found the station gone from OpenStreetMap, in Unix seconds. It stays in the list so that past
   * reports still count, but it is not shown and takes no new ones.
   */
  gone?: number;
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

export type Rejection = 'unknown_station' | 'wrong_units' | 'future' | 'too_old' | 'out_of_band' | 'throttled' | 'pass_used';
export type Freshness = 'fresh' | 'aging' | 'stale' | 'expired';

/** A page on a chain's own website with one store's prices */
export interface PricePage {
  /** Whose page it is, as people say it, such as `Love's` */
  chain: string;
  /** The website's name, such as `loves.com` */
  site: string;
  url: string;
  /**
   * How to find the prices there, when they are not in sight at once. `below`: further down the page. `first`: a list of
   * stations, with this one at its top. `all`: a list of all the chain's stations. `pick`: people look up the station.
   */
  kind?: 'below' | 'first' | 'all' | 'pick';
}

/** Where a store list from All The Places says a chain has a truck stop */
export interface ChainListing {
  /** The list's name in All The Places, such as `loves_us` */
  list: string;
  /** The store's number in that list */
  ref: string;
  /** Whose list it is, as people say it, such as `Love's` */
  chain: string;
  /** The store's own page on the chain's website, when the list has one */
  url?: string;
}
