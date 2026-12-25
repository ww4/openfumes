import {
  buildClaimTemplate, buildPointsTemplate, countryOf, unitsIn, FACILITIES, PLEDGE_FACILITIES, buildStationPriceTemplate, KIND_BOUNTY_LIST, KIND_CHARGE_REPORT, KIND_DELETION, KIND_FACILITIES, KIND_MOVE, KIND_PLEDGE, KIND_REPORT, KIND_STATION_NAME, KIND_ZAP_RECEIPT, parseChargeReport, parseFacilities, parseMove, parseReport, parseStationName, stationGeohash,
  type ChargePoints, type Charger, type ChargerId, type Facilities, type Facility, type NameAward, type PointsAward, type PublishedClaim, type Report, type Result, type StationId, type StationState,
} from '@openfumes/protocol';
import {
  applyChargeReport, applyFacilities, applyMove, applyName, applyReport, confirmedFacilities, confirmedNames, currentCosts, currentKey, emptyState, isAtLimit, keysOf, lastEarnedAt, rulesAt, stationFacilities, stationNaming, stationState, totals,
  type ApplyResult, type CurrentCost, type ScoringContext, type ScoringState, type StationFacilities, type StationNaming,
} from '@openfumes/scoring';
import { verifiedSymbol, verifyEvent, type Event, type EventTemplate } from 'nostr-tools/pure';
import { BountyBook, type BountyOffer, type LastPrice } from './bountyLists.js';
import { ChargeBook, isReportable } from './charging.js';
import type { Db } from './db.js';
import { FacilityBook } from './facilities.js';
import type { ProviderLookup } from './lightning.js';
import { MoveBook } from './moves.js';
import { isUnnamed, NameBook } from './names.js';
import { PassBook } from './passes.js';
import { PledgeBook } from './pledges.js';
import type { StationView, TrucksFrom } from './views.js';
import { paidSats, validateZapReceipt } from './zapReceipt.js';

/** How far a live event's `created_at` may be from server time. The only rule that uses the server's clock. */
const MAX_CLOCK_DIFFERENCE_S = 600;

/** How many events that could not be stored are kept to try again. A full disk is the likely reason, and a restart reads them from the relay anyway. */
const MAX_FAILED = 1000;

/** How long the sats waiting at each station are kept before they are worked out again, while nothing comes in */
const POTS_KEPT_S = 5;

export type IngestOutcome = 'processed' | 'duplicate' | 'invalid' | 'dropped_clock' | 'failed' | 'blocked' | 'restricted';

/** What drivers send. While only approved keys may send, these need one, or for a price report a pass. */
const FROM_DRIVERS: ReadonlySet<number> = new Set([KIND_REPORT, KIND_PLEDGE, KIND_BOUNTY_LIST, KIND_MOVE, KIND_STATION_NAME, KIND_CHARGE_REPORT, KIND_FACILITIES]);

export interface ScorerDeps {
  db: Db;
  ctx: ScoringContext;
  /** Chargers whose prices can be reported */
  chargers?: ReadonlyMap<ChargerId, Charger>;
  publish: (template: EventTemplate) => Promise<void>;
  /** Finds the key that signs a reporter's zap receipts. Without it, no claim is ever seen as paid. */
  providerOf?: ProviderLookup;
  /** Unix seconds */
  now: () => number;
  /** The id each redrawn station had before, to the one it has now. What was said about the old one counts for the new. */
  renamed?: ReadonlyMap<StationId, StationId>;
  /** When a station last had an official price, as far as rewards at time `at` go (official.ts). Nothing else here knows of them. */
  officialSince?: (id: StationId, at: number) => number | null;
  /**
   * Whether a key may send, while the server is in beta. Left out, anyone may. The relay checks the same list first; this
   * is so that a mistake there does not let events count. Only asked about events as they arrive: what the relay held
   * while the scorer was away was let in by the relay, and may be from someone removed since.
   */
  isApproved?: (pubkey: string) => boolean;
}

/** What handling one event led to, with what there is to publish. */
interface Ingested {
  outcome: IngestOutcome;
  result?: ApplyResult;
  awards?: (PointsAward | NameAward | ChargePoints)[];
  /** When the event was made. Awards carry it rather than the server's time, so publishing one again gives the same id. */
  createdAt?: number;
  claims?: PublishedClaim[];
}

/** Applies the rules to reports and pledges as they arrive, and stores and publishes the results. */
export class Scorer {
  readonly #deps: ScorerDeps;
  readonly pledges: PledgeBook;
  readonly bounties: BountyBook;
  readonly moves: MoveBook;
  readonly names: NameBook;
  readonly charges: ChargeBook;
  readonly facilityReports: FacilityBook;
  readonly passes: PassBook;
  readonly #store: (event: Event, report: Report, result: ApplyResult, offers: BountyOffer[]) => PublishedClaim[];
  readonly #exists: (id: string) => boolean;
  readonly #isBlocked: (event: Event) => boolean;
  #state: ScoringState = emptyState();
  /** `created_at` of the last price event published for each station since startup */
  readonly #publishedAt = new Map<StationId, number>();
  /** Events that could not be handled, to try again */
  readonly #failed = new Map<string, Event>();
  /** Stations with something blocked whose prices no relay has taken yet, or null before the first try */
  #toRepublish: Set<StationId> | null = null;
  /** What `pots` last worked out, kept for a few seconds or until something comes in. Every look at the map asks for it. */
  #pots: { at: number; pots: ReturnType<Scorer['pots']> } | null = null;
  /** Stored events the last replay could not use */
  #skipped = 0;
  /** The same thing said about the station under the id it has now */
  readonly #here: <T extends { stationId: StationId }>(said: T) => T;

  constructor(deps: ScorerDeps) {
    this.#deps = deps;
    const renamed = deps.renamed ?? new Map<StationId, StationId>();
    this.#here = (said) => {
      const now = renamed.get(said.stationId);
      return now === undefined ? said : { ...said, stationId: now };
    };
    const { db } = deps;
    this.pledges = new PledgeBook(db, deps.ctx, renamed);
    this.bounties = new BountyBook(db, deps.ctx);
    this.moves = new MoveBook(db);
    this.names = new NameBook(db);
    this.charges = new ChargeBook(db);
    this.facilityReports = new FacilityBook(db);
    this.passes = new PassBook(db, deps.now);
    const report = db.prepare('INSERT INTO reports (id, pubkey, created_at, json, anonymous) VALUES (?, ?, ?, ?, ?)');
    const line = db.prepare('INSERT INTO line_results (report_id, fuel, payment, accepted, reason) VALUES (?, ?, ?, ?, ?)');
    const award = db.prepare(
      'INSERT INTO awards (pubkey, report_id, station_id, fuel, payment, points, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    this.#store = db.transaction((event: Event, r: Report, result: ApplyResult, offers: BountyOffer[]) => {
      report.run(r.id, r.pubkey, r.createdAt, JSON.stringify(event), r.pass ? 1 : 0);
      for (const l of result.accepted) line.run(r.id, l.fuel, l.payment, 1, null);
      for (const { line: l, reason } of result.rejected) line.run(r.id, l.fuel, l.payment, 0, reason);
      for (const a of result.awards) award.run(a.pubkey, a.reportId, a.stationId, a.fuel, a.payment, a.points, a.reason);
      // A pledge is paid to someone, and an anonymous report is from nobody.
      return r.pass || result.held ? [] : this.pledges.claim(r, result.accepted, result.station, offers);
    });
    const exists = db.prepare('SELECT 1 FROM reports WHERE id = ?');
    this.#exists = (id) => exists.get(id) !== undefined;
    const blocked = db.prepare('SELECT 1 FROM blocked WHERE id IN (?, ?)');
    this.#isBlocked = (event) => blocked.get(event.id, event.pubkey) !== undefined;
  }

  /**
   * Rebuild the state in memory from the stored reports, in the order they were first scored. Publishes nothing. Gas
   * and charging prices share the limits on what one person earns, so they are taken in the order they came. Names and
   * facilities do not affect the rest, so only their order around the moves matters. A stored event that can no longer be used is left out and logged, because prices without it are better than no prices.
   */
  replay(): void {
    this.#state = emptyState();
    this.#skipped = 0;
    const use = (what: string, event: Event, apply: () => ScoringState) => {
      if (this.#isBlocked(event)) return;
      try {
        this.#state = apply();
      } catch (error) {
        this.#skipped++;
        console.error(`Left out stored ${what} ${event.id}:`, error);
      }
    };
    const moves = this.moves.all();
    const [names, charges, facilities] = [this.names.all(), this.charges.all(), this.facilityReports.all()];
    const useCharge = () => {
      const { event, at } = charges.shift()!;
      event[verifiedSymbol] = true; // checked before it was stored
      use('charging report', event, () => applyChargeReport(this.#state, parsedOrThrow(parseChargeReport(event)), at).state);
    };
    const othersBefore = (moveSeq: number) => {
      const next = (log: typeof names) => {
        if (!log[0] || log[0].afterMove >= moveSeq) return null;
        const { event } = log.shift()!;
        event[verifiedSymbol] = true; // checked before it was stored
        return event;
      };
      while (charges[0] && charges[0].afterMove < moveSeq) useCharge();
      for (let event = next(names); event; event = next(names)) {
        use('name report', event, () => applyName(this.#state, this.#here(parsedOrThrow(parseStationName(event)))).state);
      }
      for (let event = next(facilities); event; event = next(facilities)) {
        use('facility report', event, () => applyFacilities(this.#state, this.#here(parsedOrThrow(parseFacilities(event)))));
      }
    };
    const moveBefore = (seq: number) => {
      while (moves[0] && moves[0].afterReport < seq) {
        const { seq: moveSeq, from, to } = moves.shift()!;
        othersBefore(moveSeq);
        this.#state = applyMove(this.#state, from, to) ?? this.#state;
      }
    };
    const rows = this.#deps.db.prepare('SELECT seq, json FROM reports ORDER BY seq').iterate() as Iterable<{ seq: number; json: string }>;
    for (const { seq, json } of rows) {
      moveBefore(seq);
      while (charges[0] && charges[0].afterReport < seq) useCharge();
      const event = JSON.parse(json) as Event;
      event[verifiedSymbol] = true; // checked before it was stored
      use('report', event, () => applyReport(this.#state, this.#here(parsedOrThrow(parseReport(event))), this.#deps.ctx).state);
    }
    moveBefore(Infinity);
    othersBefore(Infinity);
  }

  /** Handle an event that just arrived: a report, a station's name, what it has, a charging price, a pledge, a list with rewards, a deletion, half of an account move or a zap receipt. */
  async handleEvent(event: Event): Promise<IngestOutcome> {
    const ingested = this.#tryIngest(event, true);
    await this.#publishResults(ingested);
    if (ingested.result?.station) await this.#publishStation(ingested.result.station);
    if (event.kind === KIND_ZAP_RECEIPT) await this.checkReceipts();
    return ingested.outcome;
  }

  /**
   * Handle events that reached the relay while the scorer was not listening. They are older than the clock rule allows
   * for live events, and each station's price is published once, at the end.
   */
  async handleBacklog(events: Event[]): Promise<void> {
    const changed = new Set<StationId>();
    const inOrder = [...events].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
    for (const event of inOrder) {
      const ingested = this.#tryIngest(event, false);
      await this.#publishResults(ingested);
      if (ingested.result?.station) changed.add(ingested.result.station.stationId);
    }
    for (const id of changed) {
      const station = this.station(id);
      if (station) await this.#publishStation(station);
    }
    await this.checkReceipts();
  }

  /**
   * Publish the prices again at stations where something is blocked, so that relays do not keep one that came from
   * there. A station with no other price gets an event without any. Call it after `replay`, and again until it says that
   * a relay has taken them all.
   */
  async republishBlocked(): Promise<boolean> {
    const { db, ctx } = this.#deps;
    // From the reports themselves, since one that earned nothing has no award to say where it was.
    this.#toRepublish ??= new Set((db
      .prepare('SELECT json FROM reports WHERE pubkey IN (SELECT id FROM blocked) OR id IN (SELECT id FROM blocked)')
      .pluck()
      .all() as string[]).flatMap((json) => {
        const parsed = parseReport(JSON.parse(json) as Event);
        return parsed.ok ? [this.#here(parsed.value).stationId] : [];
      }));
    for (const id of [...this.#toRepublish]) {
      const place = ctx.stations.get(id);
      const station = this.station(id) ?? (place && { stationId: id, geohash: stationGeohash(place.lat, place.lon), ...unitsIn(countryOf(place)), prices: [], pumps: [] });
      if (!station || (await this.#publishStation(station))) this.#toRepublish.delete(id);
    }
    return this.#toRepublish.size === 0;
  }

  /** How many stored events the last replay left out, and how many new ones wait to be tried again. */
  get problems(): { skipped: number; failed: number } {
    return { skipped: this.#skipped, failed: this.#failed.size };
  }

  /** Try the events again that could not be handled when they arrived. */
  async retryFailed(): Promise<void> {
    if (this.#failed.size > 0) await this.handleBacklog([...this.#failed.values()]);
  }

  /** Take in receipts for unpaid claims from other relays, for when a wallet service cannot reach this one. */
  async collectReceipts(find: (claimIds: string[]) => Promise<Event[]>): Promise<void> {
    const claimIds = this.pledges.awaitingPayment(this.#deps.now());
    if (claimIds.length === 0) return;
    const receipts = (await find(claimIds)).filter((e) => e.kind === KIND_ZAP_RECEIPT);
    if (receipts.length > 0) await this.handleBacklog(receipts);
  }

  /** Mark claims paid whose receipts hold up. Receipts whose provider cannot be reached stay for the next call. */
  async checkReceipts(): Promise<void> {
    if (!this.#deps.providerOf) return;
    for (const { event, claimId } of this.pledges.waitingReceipts()) {
      const claim = this.pledges.findClaim(claimId);
      if (!claim) continue;
      try {
        // Someone may have paid the key that a reporter has since moved from.
        const paidKey = event.tags.find((t) => t[0] === 'p')?.[1] ?? '';
        const reporter = this.currentKey(paidKey) === claim.reporter ? paidKey : claim.reporter;
        const provider = await this.#deps.providerOf(reporter);
        this.pledges.settleReceipt(event, claimId, provider !== null && validateZapReceipt(event, { ...claim, reporter }, provider), paidSats(event));
        this.#pots = null;
      } catch (error) {
        console.error(`Could not check the receipt for claim ${claimId} yet:`, error);
      }
    }
  }

  /** The key that signs everything this scorer publishes. */
  get pubkey(): string {
    return this.#deps.ctx.scorerPubkey;
  }

  station(id: StationId): StationState | null {
    return stationState(this.#state, id);
  }

  /** The newest price at a station, of any fuel, that could win a reward, or null when it has none */
  lastPrice(id: StationId): LastPrice {
    return lastEarnedAt(this.#state, id);
  }

  /**
   * What watch lists take for the newest price at a station at time `at`. An official price is one too: a reward is for a
   * price that nobody has. It keeps the id of the last report, which says what time without a price a reward is for.
   */
  #knownPrice(id: StationId, at: number): LastPrice {
    const last = this.lastPrice(id);
    const official = this.#deps.officialSince?.(id, at) ?? null;
    return official === null || (last && last.at >= official) ? last : { at: official, reportId: last?.reportId ?? 'none' };
  }

  /** Sats waiting at each station: open pledges, and what lists with automatic rewards offer now */
  pots(now: number): Map<StationId, { sats: number; verifiedSats: number; count: number; autoSats: number; truckSats: number }> {
    if (this.#pots && now >= this.#pots.at && now - this.#pots.at < POTS_KEPT_S) return this.#pots.pots;
    const pots = new Map([...this.pledges.pots(now)].map(([id, pot]) => [id, { ...pot, autoSats: 0, truckSats: 0 }]));
    const empty = { sats: 0, verifiedSats: 0, count: 0, autoSats: 0, truckSats: 0 };
    for (const [id, autoSats] of this.bounties.offeredEverywhere(now, (station) => this.#knownPrice(station, now)?.at ?? null)) {
      if (this.#isGone(id)) continue;
      pots.set(id, { ...(pots.get(id) ?? empty), autoSats });
    }
    // Pledges for whoever settles whether semis can fill up. Kept apart: no price wins them.
    for (const [id, { sats }] of this.pledges.settlePots('trucks', now)) {
      if (this.#isGone(id)) continue;
      pots.set(id, { ...(pots.get(id) ?? empty), truckSats: sats });
    }
    this.#pots = { at: now, pots };
    return pots;
  }

  /** Every station that has had a fuel price reported */
  pricedStations(): Iterable<StationId> {
    return this.#state.geohashes.keys();
  }

  /** What a station is called, with what drivers say when OpenStreetMap does not know. */
  naming(id: StationId): StationNaming & { source: StationView['nameSource'] } {
    const station = this.#deps.ctx.stations.get(id);
    if (station && !isUnnamed(station)) return { name: station.name, suggestions: [], links: [], source: station.id.startsWith('atp:') ? 'chain' : 'osm' };
    const naming = stationNaming(this.#state, id);
    if (naming.name !== null) return { ...naming, source: 'drivers' };
    // A store list's name, until drivers agree on one. It says whose list it is.
    if (station?.listedAs) return { ...naming, name: station.listedAs.name, source: 'list' };
    // Shown at once like a new price is, and marked as the word of one driver.
    const newest = naming.suggestions[0];
    return newest ? { ...naming, name: newest.name, source: 'driver' } : { ...naming, source: null };
  }

  /**
   * What a station has. Where two or more drivers agree and OpenStreetMap says otherwise, the newer word counts: a mapper's
   * change dates from the night the station list first had it.
   */
  facilities(id: StationId): { facilities: Facilities; suggestions: StationFacilities['suggestions']; trucksFrom: TrucksFrom | null } {
    const { confirmed, confirmedAt, suggestions } = stationFacilities(this.#state, id);
    const station = this.#deps.ctx.stations.get(id);
    const facilities: Facilities = { ...station?.facilities };
    let trucksFrom: TrucksFrom | null = facilities.trucks === undefined ? null : 'osm';
    // A chain's store list counts only where OpenStreetMap says nothing about trucks.
    if (facilities.trucks === undefined && station?.chain) {
      facilities.trucks = true;
      trucksFrom = 'chain';
    }
    for (const facility of FACILITIES) {
      const has = confirmed[facility];
      if (has !== undefined && (confirmedAt[facility] ?? 0) >= (station?.changed?.[facility] ?? 0)) {
        facilities[facility] = has;
        if (facility === 'trucks') trucksFrom = 'drivers';
      }
    }
    return { facilities, suggestions, trucksFrom };
  }

  /** What two or more drivers agree on that OpenStreetMap does not say, or says otherwise, and has not changed since. */
  confirmedFacilities(): ReturnType<typeof confirmedFacilities> {
    return confirmedFacilities(this.#state).filter(({ stationId, facility, has, at }) => {
      const station = this.#deps.ctx.stations.get(stationId);
      return station?.facilities?.[facility] !== has && station?.gone === undefined && at >= (station?.changed?.[facility] ?? 0);
    });
  }

  /** Where a mapper changed what drivers had agreed on, after they said it. The mapper's word is the one shown. */
  overruled(): { stationId: StationId; facility: Facility; drivers: boolean; osm: boolean | null; driversAt: number; osmAt: number }[] {
    return confirmedFacilities(this.#state).flatMap(({ stationId, facility, has, at }) => {
      const station = this.#deps.ctx.stations.get(stationId);
      const osmAt = station?.changed?.[facility];
      const osm = station?.facilities?.[facility] ?? null;
      if (!station || station.gone !== undefined || osmAt === undefined || osmAt <= at || osm === has) return [];
      return [{ stationId, facility, drivers: has, osm, driversAt: at, osmAt }];
    });
  }

  /** What drivers say charging costs at a charger. */
  costs(id: ChargerId): CurrentCost[] {
    return currentCosts(this.#state, id);
  }

  /** Names two or more drivers agree on, for stations that still have none in OpenStreetMap. */
  confirmedNames(): ReturnType<typeof confirmedNames> {
    return confirmedNames(this.#state).filter(({ stationId }) => this.naming(stationId).source === 'drivers');
  }

  totals(): Map<string, { points: number; accepted: number }> {
    return totals(this.#state);
  }

  /** Whether someone has reported as many stations and chargers in the last day as points and rewards are for. */
  isAtLimit(pubkey: string): boolean {
    return isAtLimit(this.#state, pubkey, this.#deps.now());
  }

  /** The key a person uses now, given any key they have used. */
  currentKey(pubkey: string): string {
    return currentKey(this.#state, pubkey);
  }

  /** Every key a person has used, given any of them. */
  keysOf(pubkey: string): string[] {
    return keysOf(this.#state, this.currentKey(pubkey));
  }

  /** Whether a station has closed or been taken off the map. Nothing new is said about it, but what was said still counts. */
  #isGone(id: StationId): boolean {
    return this.#deps.ctx.stations.get(id)?.gone !== undefined;
  }

  /** One event that cannot be handled must not stop the others. */
  #tryIngest(event: Event, live: boolean): Ingested {
    try {
      const ingested = this.#ingest(event, live);
      if (ingested.outcome === 'processed') this.#pots = null;
      this.#failed.delete(event.id);
      return ingested;
    } catch (error) {
      if (!this.#failed.has(event.id)) {
        console.error(`Could not handle event ${event.id} of kind ${event.kind}:`, error);
        if (this.#failed.size < MAX_FAILED) this.#failed.set(event.id, event);
      }
      return { outcome: 'failed' };
    }
  }

  /** Everything up to the stored result happens without awaiting, so reports are scored strictly one at a time. */
  #ingest(event: Event, live: boolean): Ingested {
    if (this.#isBlocked(event)) return { outcome: 'blocked' };
    if (event.kind === KIND_DELETION) return { outcome: this.pledges.cancel(event, (key) => this.currentKey(key)) ? 'processed' : 'invalid' };
    if (event.kind === KIND_ZAP_RECEIPT) return { outcome: this.#keepReceipt(event) ? 'processed' : 'invalid' };
    if (this.#exists(event.id) || this.pledges.has(event.id) || this.bounties.has(event.id) || this.names.has(event.id) || this.charges.has(event.id) || this.facilityReports.has(event.id)) return { outcome: 'duplicate' };

    if (live && !this.#maySend(event)) return { outcome: 'restricted' };
    const ahead = event.created_at - this.#deps.now();
    const badClock = ahead > MAX_CLOCK_DIFFERENCE_S || (live && ahead < -MAX_CLOCK_DIFFERENCE_S);
    if (event.kind === KIND_PLEDGE) {
      if (badClock) return { outcome: 'dropped_clock' };
      return { outcome: this.pledges.add(event, this.currentKey(event.pubkey)) ? 'processed' : 'invalid' };
    }
    if (event.kind === KIND_BOUNTY_LIST) {
      if (badClock) return { outcome: 'dropped_clock' };
      return { outcome: this.bounties.add(event, this.currentKey(event.pubkey)) ? 'processed' : 'invalid' };
    }
    if (event.kind === KIND_MOVE) {
      if (badClock) return { outcome: 'dropped_clock' };
      return { outcome: this.#move(event) ? 'processed' : 'invalid' };
    }
    if (event.kind === KIND_STATION_NAME) return badClock ? { outcome: 'dropped_clock' } : this.#name(event);
    if (event.kind === KIND_CHARGE_REPORT) return badClock ? { outcome: 'dropped_clock' } : this.#charge(event);
    if (event.kind === KIND_FACILITIES) return badClock ? { outcome: 'dropped_clock' } : this.#keepFacilities(event);
    const parsed = parseReport(event);
    if (!parsed.ok || this.#isGone(parsed.value.stationId)) return { outcome: 'invalid' };
    if (badClock) return { outcome: 'dropped_clock' };
    const report = this.#here(parsed.value);
    const { pass, pubkey, createdAt } = report;
    if (pass && !this.passes.isGenuine(pass, pubkey, createdAt)) return { outcome: 'invalid' };

    // What lists offered just before this report, going by the price it may replace
    const offers = pass ? [] : this.bounties.offers(report.stationId, this.#knownPrice(report.stationId, report.createdAt), report.createdAt, (key) => this.currentKey(key));
    const result = applyReport(this.#state, report, this.#deps.ctx);
    const claims = this.#store(event, { ...report, pubkey: pass ? pubkey : this.currentKey(pubkey) }, result, offers);
    this.#state = result.state;
    return { outcome: 'processed', createdAt: report.createdAt, result, awards: result.awards, claims };
  }

  /** Whether an event is from someone approved under any of their keys, or is a price report that claims a pass, which is checked later. */
  #maySend(event: Event): boolean {
    const { isApproved } = this.#deps;
    if (!isApproved || !FROM_DRIVERS.has(event.kind)) return true;
    if (event.kind === KIND_REPORT && event.tags.some((t) => t[0] === 'pass')) return true;
    return this.keysOf(event.pubkey).some(isApproved);
  }

  /** Take in a station's name. Only stations that OpenStreetMap has no name for can be given one. */
  #name(event: Event): Ingested {
    const parsed = parseStationName(event);
    if (!parsed.ok || parsed.value.pubkey === this.#deps.ctx.scorerPubkey || this.#isGone(parsed.value.stationId)) return { outcome: 'invalid' };
    const named = this.#here(parsed.value);
    const station = this.#deps.ctx.stations.get(named.stationId);
    if (!station || !isUnnamed(station)) return { outcome: 'invalid' };
    const { state, awards } = applyName(this.#state, named);
    this.names.add({ ...named, pubkey: this.currentKey(named.pubkey) }, event, awards);
    this.#state = state;
    return { outcome: 'processed', createdAt: named.createdAt, awards };
  }

  /**
   * Take in what someone says a station has. An answer that settles a question that pledges are for, by being the second
   * to agree, wins them.
   */
  #keepFacilities(event: Event): Ingested {
    const parsed = parseFacilities(event);
    if (!parsed.ok || parsed.value.pubkey === this.#deps.ctx.scorerPubkey || this.#isGone(parsed.value.stationId)) return { outcome: 'invalid' };
    const report = this.#here(parsed.value);
    if (!this.#deps.ctx.stations.has(report.stationId)) return { outcome: 'invalid' };
    const before = stationFacilities(this.#state, report.stationId).confirmed;
    const state = applyFacilities(this.#state, report);
    const after = stationFacilities(state, report.stationId).confirmed;
    const answer = { ...report, pubkey: this.currentKey(report.pubkey) };
    const claims = this.#deps.db.transaction(() => {
      this.facilityReports.add(answer, event);
      return PLEDGE_FACILITIES.flatMap((facility) => {
        const has = after[facility];
        return before[facility] === undefined && has !== undefined && report.facilities[facility] === has ? this.pledges.claimSettled(answer, facility, has) : [];
      });
    })();
    this.#state = state;
    return { outcome: 'processed', createdAt: report.createdAt, claims };
  }

  /** Take in what charging costs at a charger. */
  #charge(event: Event): Ingested {
    const parsed = parseChargeReport(event);
    if (!parsed.ok || parsed.value.pubkey === this.#deps.ctx.scorerPubkey) return { outcome: 'invalid' };
    const charger = this.#deps.chargers?.get(parsed.value.chargerId);
    if (!charger || !isReportable(charger, parsed.value)) return { outcome: 'invalid' };
    const { state, awards, rejected } = applyChargeReport(this.#state, parsed.value, { lat: charger.lat, lon: charger.lon });
    if (rejected) return { outcome: 'invalid' };
    this.charges.add({ ...parsed.value, pubkey: this.currentKey(parsed.value.pubkey) }, event, awards, charger);
    this.#state = state;
    return { outcome: 'processed', createdAt: parsed.value.createdAt, awards };
  }

  /** Take in half of an account move, and make the move once both halves are here. False if it cannot be made. */
  #move(event: Event): boolean {
    const parsed = parseMove(event);
    if (!parsed.ok) return false;
    const { from, to } = parsed.value;
    if ([from, to].includes(this.#deps.ctx.scorerPubkey)) return false;
    if ([from, to].some((pubkey) => this.#isBlocked({ ...event, pubkey }))) return false;
    const next = applyMove(this.#state, from, to);
    if (!next) return false;
    if (!this.moves.keep(parsed.value, event)) return true;
    this.moves.complete(from, to);
    this.#state = next;
    return true;
  }

  #keepReceipt(event: Event): boolean {
    const claimId = event.tags.find((t) => t[0] === 'e')?.[1];
    const claim = claimId ? this.pledges.findClaim(claimId) : null;
    if (!claim || claim.paidAt !== null || !verifyEvent(event)) return false;
    this.pledges.saveReceipt(event, claim.id);
    return true;
  }

  async #publishResults({ createdAt = 0, awards, claims }: Ingested): Promise<void> {
    for (const award of awards ?? []) await this.#publish(buildPointsTemplate(award, createdAt, rulesAt(createdAt)));
    for (const claim of claims ?? []) await this.#publish(buildClaimTemplate(claim, claim.createdAt, rulesAt(claim.createdAt)));
  }

  /** Whether a relay took it */
  async #publishStation(station: StationState): Promise<boolean> {
    // Relays keep the newest event per station, and break a tie by id, so a second change must have a later time.
    const last = this.#publishedAt.get(station.stationId) ?? 0;
    const createdAt = Math.max(this.#deps.now(), last + 1);
    this.#publishedAt.set(station.stationId, createdAt);
    return this.#publish(buildStationPriceTemplate(station, createdAt, rulesAt(createdAt)));
  }

  async #publish(template: EventTemplate): Promise<boolean> {
    try {
      await this.#deps.publish(template);
      return true;
    } catch (error) {
      console.error(`Could not publish a kind ${template.kind} event:`, error);
      return false;
    }
  }
}

function parsedOrThrow<T>(parsed: Result<T>): T {
  if (!parsed.ok) throw new Error(`It no longer parses: ${parsed.error}`);
  return parsed.value;
}
