import type { AwardReason, ChargeCost, ChargePoints, Charger, Country, Facilities, Facility, Fuel, NameAward, Payment, Pledge, ExchangeRate, PriceEvidence, PriceStatus, PriceUnits, PublishedClaim, PumpMismatch, Speed, StationId } from '@openfumes/protocol';
import type { Freshness, PricePage, Rejection } from '@openfumes/scoring';

// What the HTTP API returns. Types only, so the web app can share them.

export type LonLat = [lon: number, lat: number];

/**
 * What amounts are in: `mills` are thousandths of this currency's dollar for one of this unit. The server always says so.
 * Left out by a server from before it could be anything but US dollars per gallon.
 */
export type SaysUnits = Partial<PriceUnits>;

/** OpenStreetMap, a chain's own store list, or two or more drivers who agree */
export type TrucksFrom = 'osm' | 'chain' | 'drivers';

/** A price at a station, in the units that the station gives */
export interface PriceView {
  fuel: Fuel;
  payment: Payment;
  mills: number;
  observedAt: number;
  status: PriceStatus;
  freshness: Freshness;
  /** What the price was read from, or null when someone typed it */
  evidence: PriceEvidence | null;
  /** Sent with a one-time pass, by a driver in good standing who did not say who they are */
  anonymous?: true;
}

/** A government's prices at a station, all of one moment */
export interface OfficialView {
  /** Who publishes them, to be named wherever they are shown */
  source: string;
  /** The day in Quebec, `2026-12-23` */
  date: string;
  observedAt: number;
  freshness: Freshness;
  prices: { fuel: Fuel; mills: number }[];
}

/** A key that signs passes for anonymous reports */
export interface PassKeyView {
  id: string;
  /** The public key, DER in base64 */
  spki: string;
  from: number;
  until: number;
}

export interface PassesView {
  keyId: string;
  /** In the order they were asked for, base64url, still hidden */
  signatures: string[];
}

/** Its units are those of `prices`, `pumps` and `estimate`. */
export interface StationView extends SaysUnits {
  id: StationId;
  /** Left out like the units. A station outside the US is sent only to who asked for its country. */
  country?: Country;
  /** `Gas station` when nobody knows better */
  name: string;
  /** Where the name is from: OpenStreetMap, a chain's store list (`chain` for a stop only a list has, `list` for a station OpenStreetMap has without a name), two or more drivers who agree, or one driver. Null when there is none. */
  nameSource: 'osm' | 'chain' | 'list' | 'drivers' | 'driver' | null;
  /** Whose store list the name is from, when `nameSource` is `list`, such as `Valero` */
  nameFrom?: string;
  /** Names that one driver has given, newest first, until two agree. The first of them is the one shown. */
  nameSuggestions: { name: string; by: string; link: string | null }[];
  /** Pages that drivers gave as evidence for a name of theirs. Anyone can give any page. */
  nameLinks: string[];
  brand: string | null;
  lat: number;
  lon: number;
  /** What the place has, as far as anyone knows. Left out when nothing is known. */
  facilities?: Facilities;
  /** Who says whether semi trucks fill up here, when anyone does */
  trucksFrom?: TrucksFrom;
  /**
   * The chain whose own store list has a truck stop here, from All The Places. With `unconfirmed`, OpenStreetMap does not
   * have the station at all yet, and only the list says it is here.
   */
  chain?: { name: string; url?: string };
  /**
   * The station's own page on its chain's website, which shows its prices. A link for people: the server never reads the
   * page, and what is on it is not in `prices`.
   */
  pricePage?: PricePage;
  unconfirmed?: true;
  /** What single drivers say that is not confirmed, newest first. A station has it, or not, once two agree. */
  facilitySuggestions?: { facility: Facility; has: boolean; by: string }[];
  phone?: string;
  /** Opening hours as OpenStreetMap writes them */
  hours?: string;
  /** Street and town, when OpenStreetMap has them */
  address?: string;
  /** Where trucks fill up, when that is apart from the pumps for cars */
  truckPumps?: { lat: number; lon: number };
  /** How high a vehicle can be to fit under the roof over the pumps, in inches */
  clearanceIn?: number;
  prices: PriceView[];
  /** Pumps that lately showed one price and charged another */
  pumps: PumpMismatch[];
  /**
   * Prices that a government publishes for this station: in Quebec those of the Régie de l'énergie, at 7 in the morning. They
   * are not reports and not under the licence of `prices`, and say who must be named. Left out when there are none under 14
   * days old. An app shows the newer of these and `prices`, as `newerPrices` in packages/scoring does.
   */
  official?: OfficialView;
  /** Regional average in mills, for each fuel without a price under 14 days old */
  estimate: Partial<Record<Fuel, number>>;
  /** Sats promised by open pledges to whoever reports a price */
  potSats: number;
  /** The part of it promised by verified pledgers */
  verifiedSats: number;
  pledgeCount: number;
  /** Sats that lists with automatic rewards offer now for a price here. Left out when none do. */
  autoSats?: number;
  /**
   * When signs on the map say this may be a truck stop but neither OpenStreetMap nor drivers have said whether semis can
   * fill up here: what the signs are, for asking drivers nearby. Left out otherwise.
   */
  truckQuestion?: { sources: string[] };
  /** Only in search results: the station is at exactly the address that was searched for */
  addressMatch?: true;
  /** Sats in open pledges for whoever settles whether semis can fill up here. Left out when there are none. */
  truckSats?: number;
}

export interface RouteStation extends StationView {
  alongM: number;
  offsetM: number;
  /** The lowest recent price on the route. Without a recent exchange rate, the lowest in each country is marked. */
  cheapest: boolean;
}

export interface RouteView {
  distanceM: number;
  durationS: number;
  line: LonLat[];
  /** Who to name beside the route, if its planner asks for that */
  credit: string | null;
  stations: RouteStation[];
}

/** A charger with what drivers say it costs, at most one price for each speed. */
export interface ChargerView extends Charger {
  reported: { speed: Speed; cost: ChargeCost; observedAt: number; status: PriceStatus; freshness: Freshness }[];
}

export interface RouteCharger extends ChargerView {
  alongM: number;
  offsetM: number;
}

export interface ChargerRouteView {
  distanceM: number;
  durationS: number;
  line: LonLat[];
  /** Who to name beside the route, if its planner asks for that */
  credit: string | null;
  chargers: RouteCharger[];
  /** Whether there were too many to send, so the slower ones were left out */
  cut: boolean;
}

export interface ReporterView {
  /** On how many different days they lately had a report accepted. Enough of them, and they can get passes for anonymous reports. */
  days: number;
  /** The key this one has moved to, which has its points now */
  movedTo: string | null;
  points: number;
  accepted: number;
  /**
   * Set when they reported as many different stations and chargers in the last 24 hours as points and rewards are for, so that the app can
   * say so. Anyone can work it out from the public reports.
   */
  atLimit?: true;
  /** For prices, newest first */
  awards: { reportId: string; stationId: StationId; fuel: Fuel; payment: Payment; points: number; reason: AwardReason }[];
  /** For charging prices, newest first */
  chargeAwards: Omit<ChargePoints, 'pubkey'>[];
  /** For naming stations, newest first */
  nameAwards: Omit<NameAward, 'pubkey'>[];
}

/** One report a person made, of gas prices or of what charging costs */
export interface PastReport extends SaysUnits {
  id: string;
  observedAt: number;
  /** The name of the station or charger */
  place: string;
  /** Everything it has earned so far */
  points: number;
  /** Gas prices, each with the reason it did not count if there is one */
  prices: { fuel: Fuel; payment: Payment; mills: number; rejected: Rejection | null }[];
  charge: { speed: Speed; cost: ChargeCost } | null;
}

/** One place on the leaderboard */
export interface LeaderView {
  pubkey: string;
  points: number;
  accepted: number;
}

/** Who does the scoring here. A pledge names this key, and only it can say who won. */
export interface ScorerView {
  pubkey: string;
  /** The version of the scoring rules */
  rules: string;
}

/** How a pledger has kept their promises. `lapsed` claims went 14 days without payment. */
export interface PledgerRecord {
  open: number;
  paid: number;
  lapsed: number;
  /** Has paid at least three different established people, and nearly every claim that came due */
  verified: boolean;
}

export interface PledgeView extends Pledge {
  record: PledgerRecord;
  /** Where it was pledged, or null when the station is no longer known */
  station: StationView | null;
}

export type ClaimStatus = 'unpaid' | 'paid' | 'lapsed';

/** A claim with what its pledger needs to decide whether to pay. */
export interface ClaimView extends PublishedClaim {
  stationName: string;
  /** The reported price that won it. Left out when an answer won it by settling a question (see `settled`), and for a station in a country that was not asked for. */
  price?: { fuel: Fuel; payment: Payment; mills: number } & SaysUnits;
  /** Whether a second person has reported the same price */
  confirmed: boolean;
  /** Whether one who did is established: had reports accepted on several days, over a week or more. False once it is paid. */
  confirmedByEstablished: boolean;
  reporterPoints: number;
  /** Whether the reporter is. False once it is paid. */
  reporterEstablished: boolean;
  status: ClaimStatus;
  paidAt: number | null;
  /**
   * For a reward from a watch list: the most that list pays at one station. A reporter's wallet that takes no less than
   * more than the reward may be paid up to this.
   */
  listMaxSats?: number;
}

/** Rewards that were paid, to show that they are. Who paid whom is left out, and so is the claim's id, which leads to both. */
export interface PaidRewardsView {
  count: number;
  sats: number;
  /** Newest first */
  recent: { stationName: string; address: string | null; sats: number; paidAt: number }[];
}

/** What a person says about themselves on Nostr. Anyone can pick any name, so it proves nothing. */
export interface PersonView {
  name: string | null;
}

/** Where stations have recent prices, for the map when it shows the whole country */
export interface ActivityView {
  /** How far back it looks: 7 days, or 30 or 90 while few places have prices */
  days: 7 | 30 | 90;
  cells: ActivityCell[];
}

/** An area about 45 miles across where stations have a price from the last `days` days */
export interface ActivityCell {
  id: string;
  center: LonLat;
  /** A closed ring */
  outline: LonLat[];
  /** 3 for the busiest areas, against the busiest of all */
  shade: 1 | 2 | 3;
}

/** The Bank of Canada's daily average for the US dollar in Canadian dollars, or null when there is no recent one */
export interface ExchangeRateView {
  rate: ExchangeRate | null;
}

/** Whether a key may send to this server, which is in beta */
export interface AccessView {
  /** Everyone may send, so there is nothing to ask for */
  open: boolean;
  approved: boolean;
  /** Whether this key has asked, and is not approved yet or was turned down */
  asked: boolean;
}
