import { buildClaimTemplate, countryOf, unitsIn, type Claim, type Country, type FacilityReport, isPledgeFacility, parseDeletion, parsePledge, parseReport, type Fuel, type Pledge, type PledgeFacility, type Payment, type PriceLine, type PublishedClaim, type Report, type StationId, type StationState } from '@openfumes/protocol';
import { CLAIM_PAY_WINDOW_S, CONFIRM_WINDOW_S, ESTABLISHED_MIN_DAYS, ESTABLISHED_MIN_SPAN_S, isForEngines, judgePledge, matchPledges, matchSettled, rulesAt, sameMills, VERIFIED_MIN_PEOPLE, VERIFIED_MIN_SHARE, type ScoringContext } from '@openfumes/scoring';
import { getEventHash, type Event } from 'nostr-tools/pure';
import type { BountyOffer } from './bountyLists.js';
import type { Db } from './db.js';
import type { ClaimView, PledgerRecord } from './views.js';

/** Enough for now, and few enough to ask a public relay about at once */
const MAX_AWAITED = 200;

/** SQL for leaving out the pledges and claims of people, reports and pledges that are blocked */
const BLOCKED = '(SELECT id FROM blocked)';
const COUNTS = `id NOT IN ${BLOCKED} AND pubkey NOT IN ${BLOCKED}`;
const CLAIM_COUNTS = `reporter NOT IN ${BLOCKED} AND report_id NOT IN ${BLOCKED} AND pledge_id NOT IN ${BLOCKED}`;
/** SQL for pledges for a price, which is every pledge without a facility */
const FOR_PRICE = 'facility IS NULL';

interface PledgeRow {
  id: string;
  pubkey: string;
  station_id: string;
  fuel: Fuel | null;
  sats: number;
  created_at: number;
  expires_at: number;
  json: string;
  facility: string | null;
}

interface ClaimRow {
  id: string;
  pledge_id: string;
  report_id: string;
  pledger: string;
  reporter: string;
  station_id: string;
  sats: number;
  created_at: number;
  /** Null for a claim won by settling a facility */
  fuel: Fuel | null;
  payment: Payment | null;
  mills: number | null;
  confirmed: number;
  settled: string | null;
  settled_has: number | null;
  paid_at: number | null;
  /** From pledges.list: the list with automatic rewards it came from, if it did */
  list: string | null;
}

/** SQL for whether someone had reports by name accepted on enough days, far enough apart */
const isEstablishedSql = (person: string) => `
  (SELECT count(DISTINCT r.created_at / 86400) >= ${ESTABLISHED_MIN_DAYS} AND max(r.created_at) - min(r.created_at) >= ${ESTABLISHED_MIN_SPAN_S}
   FROM reports r
   WHERE r.pubkey = ${person} AND r.anonymous = 0 AND EXISTS (SELECT 1 FROM line_results l WHERE l.report_id = r.id AND l.accepted = 1))`;

/**
 * Pledges and the claims on them. Kept in the database rather than in memory, because whether a claim was paid comes
 * from outside and cannot be worked out again by replaying reports.
 */
export class PledgeBook {
  readonly #db: Db;
  readonly #ctx: ScoringContext;
  readonly #renamed: ReadonlyMap<StationId, StationId>;

  /** `renamed` has the id each redrawn station had before, to the one it has now. */
  constructor(db: Db, ctx: ScoringContext, renamed: ReadonlyMap<StationId, StationId> = new Map()) {
    this.#db = db;
    this.#ctx = ctx;
    this.#renamed = renamed;
  }

  #countryOf(station: StationId): Country {
    return countryOf(this.#ctx.stations.get(station));
  }

  has(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM pledges WHERE id = ?').get(id) !== undefined;
  }

  /** Store a pledge for the key its author uses now. False if it is malformed or outside the limits. */
  add(event: Event, pubkey = event.pubkey): boolean {
    const parsed = parsePledge(event);
    if (!parsed.ok) return false;
    const p = { ...parsed.value, stationId: this.#renamed.get(parsed.value.stationId) ?? parsed.value.stationId };
    if (judgePledge(p, this.#ctx) || this.#ctx.stations.get(p.stationId)?.gone !== undefined) return false;
    this.#db
      .prepare('INSERT INTO pledges (id, pubkey, station_id, fuel, sats, created_at, expires_at, status, json, facility) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, pubkey, p.stationId, p.fuel, p.sats, p.createdAt, p.expiresAt, 'open', JSON.stringify(event), p.facility ?? null);
    return true;
  }

  /** Cancel the pledges a deletion names, if they are the author's own and nobody has won them. */
  cancel(event: Event, currentKey = (key: string) => key): boolean {
    const parsed = parseDeletion(event);
    if (!parsed.ok) return false;
    const cancel = this.#db.prepare("UPDATE pledges SET status = 'cancelled' WHERE id = ? AND pubkey = ? AND status = 'open'");
    return parsed.value.ids.map((id) => cancel.run(id, currentKey(parsed.value.pubkey)).changes).some((changes) => changes > 0);
  }

  /**
   * Record the claims a report wins. Call it in the transaction that stores the report, with the station's new state and
   * what lists with automatic rewards offered there just before it.
   */
  claim(report: Report, accepted: PriceLine[], station: StationState | null, offers: BountyOffer[] = []): PublishedClaim[] {
    if (accepted.length === 0 || report.pubkey === this.#ctx.scorerPubkey) return [];
    const open = this.#db.prepare(`SELECT * FROM pledges WHERE station_id = ? AND status = 'open' AND ${FOR_PRICE} AND ${COUNTS} ORDER BY seq`).all(report.stationId) as PledgeRow[];
    // Each reward won is stored as a pledge that was claimed at once, so that it is paid, counted and shown like one.
    const won = isForEngines(accepted) ? offers.filter((o) => o.owner !== report.pubkey) : [];
    const addWon = this.#db.prepare(
      "INSERT INTO pledges (id, pubkey, station_id, fuel, sats, created_at, expires_at, status, json, list) VALUES (?, ?, ?, NULL, ?, ?, ?, 'claimed', ?, ?)",
    );
    for (const o of won) addWon.run(o.bountyId, o.owner, report.stationId, o.sats, report.createdAt, report.createdAt + 1, o.json, o.address);
    const bounties: Pledge[] = won.map((o) => ({
      id: o.bountyId, pubkey: o.owner, createdAt: report.observedAt - 1, stationId: report.stationId, geohash: '',
      scorer: this.#ctx.scorerPubkey, fuel: null, sats: o.sats, expiresAt: report.createdAt + 1, note: '',
    }));
    const listOf = new Map(won.map((o) => [o.bountyId, o.address]));
    const insert = this.#db.prepare(
      'INSERT INTO claims (id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, fuel, payment, mills, confirmed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const fuelOf = new Map(open.map((p) => [p.id, p.fuel]));
    const close = this.#db.prepare("UPDATE pledges SET status = 'claimed' WHERE id = ?");
    return matchPledges([...open.map(toPledge), ...bounties], report, accepted).map((matched) => {
      const list = listOf.get(matched.pledgeId);
      const claim: Claim = list ? { ...matched, list } : matched;
      // The event is signed later, but its id does not depend on the signature.
      const createdAt = report.createdAt;
      const id = getEventHash({ ...buildClaimTemplate(claim, createdAt, rulesAt(createdAt)), pubkey: this.#ctx.scorerPubkey });
      const wanted = fuelOf.get(claim.pledgeId) ?? null;
      // A pledge or reward for any fuel is for what goes in a car or truck.
      const line = accepted.find((l) => (wanted === null ? isForEngines([l]) : l.fuel === wanted))!; // matchPledges found one
      const confirmed = station?.prices.some(
        (p) => p.reportId === report.id && p.fuel === line.fuel && p.payment === line.payment && p.status === 'confirmed',
      );
      insert.run(
        id, claim.pledgeId, claim.reportId, claim.pledger, claim.reporter, claim.stationId, claim.sats, createdAt,
        line.fuel, line.payment, line.mills, confirmed ? 1 : 0,
      );
      close.run(claim.pledgeId);
      return { ...claim, id, createdAt };
    });
  }

  /**
   * Record the claims an answer wins by settling a question that open pledges are for. Call it in the transaction that
   * stores the answer, when the answer has just made the facility confirmed one way or the other.
   */
  claimSettled(answer: FacilityReport, facility: PledgeFacility, has: boolean): PublishedClaim[] {
    if (answer.pubkey === this.#ctx.scorerPubkey) return [];
    const open = this.#db
      .prepare(`SELECT * FROM pledges WHERE station_id = ? AND status = 'open' AND facility = ? AND ${COUNTS} ORDER BY seq`)
      .all(answer.stationId, facility) as PledgeRow[];
    const insert = this.#db.prepare(
      'INSERT INTO claims (id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, confirmed, settled, settled_has) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    );
    const close = this.#db.prepare("UPDATE pledges SET status = 'claimed' WHERE id = ?");
    return matchSettled(open.map(toPledge), answer, facility, has).map((claim) => {
      const createdAt = answer.createdAt;
      const id = getEventHash({ ...buildClaimTemplate(claim, createdAt, rulesAt(createdAt)), pubkey: this.#ctx.scorerPubkey });
      insert.run(id, claim.pledgeId, claim.reportId, claim.pledger, claim.reporter, claim.stationId, claim.sats, createdAt, facility, has ? 1 : 0);
      close.run(claim.pledgeId);
      return { ...claim, id, createdAt };
    });
  }

  findClaim(id: string): (PublishedClaim & { paidAt: number | null }) | null {
    const row = this.#db.prepare('SELECT c.*, p.list FROM claims c JOIN pledges p ON p.id = c.pledge_id WHERE c.id = ?').get(id) as ClaimRow | undefined;
    return row ? { ...toClaim(row), paidAt: row.paid_at } : null;
  }

  /** Unpaid claims that a receipt may still turn up for, newest first. */
  awaitingPayment(now: number): string[] {
    return this.#db
      .prepare('SELECT id FROM claims WHERE paid_at IS NULL AND created_at > ? ORDER BY seq DESC LIMIT ?')
      .pluck()
      .all(now - 2 * CLAIM_PAY_WINDOW_S, MAX_AWAITED) as string[];
  }

  /** Keep a receipt until the key it must be signed with is known. */
  saveReceipt(event: Event, claimId: string): void {
    this.#db.prepare('INSERT OR IGNORE INTO receipts (id, claim_id, json) VALUES (?, ?, ?)').run(event.id, claimId, JSON.stringify(event));
  }

  /** Receipts waiting to be checked, for claims that are still unpaid. */
  waitingReceipts(): { event: Event; claimId: string }[] {
    const rows = this.#db
      .prepare('SELECT r.json, r.claim_id FROM receipts r JOIN claims c ON c.id = r.claim_id WHERE r.checked = 0 AND c.paid_at IS NULL')
      .all() as { json: string; claim_id: string }[];
    return rows.map((r) => ({ event: JSON.parse(r.json) as Event, claimId: r.claim_id }));
  }

  /** `paidSats` is what the receipt's invoice was for, when that is known. */
  settleReceipt(receipt: Event, claimId: string, valid: boolean, paidSats: number | null = null): void {
    this.#db.transaction(() => {
      this.#db.prepare('UPDATE receipts SET checked = 1 WHERE id = ?').run(receipt.id);
      if (!valid) return;
      this.#db.prepare('UPDATE claims SET paid_at = ?, receipt_id = ?, paid_sats = ? WHERE id = ? AND paid_at IS NULL').run(receipt.created_at, receipt.id, paidSats, claimId);
    })();
  }

  /** Whether someone has reported here for a while. Anyone can work this out from the public reports. */
  isEstablished(pubkey: string): boolean {
    return this.#db.prepare(`SELECT ${isEstablishedSql('?')}`).pluck().get(pubkey) === 1;
  }

  /** Whether someone established, other than the reporter, reported the price that won a claim, or gave the same answer. */
  #confirmedByEstablished(claim: ClaimRow): boolean {
    if (claim.settled !== null) {
      const agreed = this.#db
        .prepare(`
          SELECT DISTINCT pubkey, json FROM facility_reports
          WHERE station_id = ? AND pubkey <> ? AND id <> ? AND id NOT IN ${BLOCKED} AND pubkey NOT IN ${BLOCKED}`)
        .all(claim.station_id, claim.reporter, claim.report_id) as { pubkey: string; json: string }[];
      const answer = claim.settled_has === 1 ? 'yes' : 'no';
      return agreed.some(({ pubkey, json }) =>
        (JSON.parse(json) as Event).tags.some((t) => t[0] === 'facility' && t[1] === claim.settled && t[2] === answer) && this.isEstablished(pubkey));
    }
    const others = this.#db
      .prepare(`
        SELECT DISTINCT r.pubkey, r.json FROM awards a JOIN reports r ON r.id = a.report_id
        WHERE a.station_id = ? AND a.fuel = ? AND a.payment = ? AND r.pubkey <> ? AND r.anonymous = 0 AND abs(r.created_at - ?) <= ?
          AND r.id NOT IN ${BLOCKED} AND r.pubkey NOT IN ${BLOCKED}`)
      .all(claim.station_id, claim.fuel, claim.payment, claim.reporter, claim.created_at, CONFIRM_WINDOW_S) as { pubkey: string; json: string }[];
    return others.some(({ pubkey, json }) => {
      const report = parseReport(JSON.parse(json) as Event);
      const line = report.ok ? report.value.prices.find((l) => l.fuel === claim.fuel && l.payment === claim.payment) : undefined;
      return line !== undefined && claim.mills !== null && sameMills(line.mills, claim.mills, this.#countryOf(claim.station_id)) && this.isEstablished(pubkey);
    });
  }

  /** Everyone who has shown that they keep their pledges. */
  verified(now: number): Set<string> {
    // Counting people rather than payments, and only established ones, makes it harder to earn by paying yourself. It
    // is not proof: a receipt is the word of the reporter's wallet service, and anyone can run one.
    const rows = this.#db
      .prepare(`
        SELECT pledger FROM claims WHERE reporter <> pledger AND ${CLAIM_COUNTS} GROUP BY pledger
        HAVING count(DISTINCT CASE WHEN paid_at IS NOT NULL AND ${isEstablishedSql('claims.reporter')} THEN reporter END) >= ?
          AND count(paid_at) >= ? * sum(paid_at IS NOT NULL OR created_at < ?)`)
      .pluck()
      .all(VERIFIED_MIN_PEOPLE, VERIFIED_MIN_SHARE, now - CLAIM_PAY_WINDOW_S) as string[];
    return new Set(rows);
  }

  /** Open pledges by station. */
  pots(now: number): Map<StationId, { sats: number; verifiedSats: number; count: number }> {
    const verified = this.verified(now);
    const rows = this.#db
      .prepare(`SELECT station_id, pubkey, sats FROM pledges WHERE status = 'open' AND expires_at > ? AND ${FOR_PRICE} AND ${COUNTS}`)
      .all(now) as { station_id: string; pubkey: string; sats: number }[];
    const pots = new Map<StationId, { sats: number; verifiedSats: number; count: number }>();
    for (const { station_id, pubkey, sats } of rows) {
      const pot = pots.get(station_id) ?? { sats: 0, verifiedSats: 0, count: 0 };
      pot.sats += sats;
      pot.count++;
      if (verified.has(pubkey)) pot.verifiedSats += sats;
      pots.set(station_id, pot);
    }
    return pots;
  }

  /** Sats in open pledges for settling a facility, by station. */
  settlePots(facility: PledgeFacility, now: number): Map<StationId, { sats: number; count: number }> {
    const rows = this.#db
      .prepare(`SELECT station_id, coalesce(sum(sats), 0) AS sats, count(*) AS count FROM pledges WHERE status = 'open' AND expires_at > ? AND facility = ? AND ${COUNTS} GROUP BY station_id`)
      .all(now, facility) as { station_id: string; sats: number; count: number }[];
    return new Map(rows.map((r) => [r.station_id, { sats: r.sats, count: r.count }]));
  }

  /** One person's open pledges, newest first. */
  openBy(pubkey: string, now: number): Pledge[] {
    const rows = this.#db
      .prepare(`SELECT * FROM pledges WHERE pubkey = ? AND status = 'open' AND expires_at > ? AND ${COUNTS} ORDER BY seq DESC LIMIT 200`)
      .all(pubkey, now) as PledgeRow[];
    return rows.map(toPledge);
  }

  openAt(stationId: StationId, now: number): Pledge[] {
    const rows = this.#db
      .prepare(`SELECT * FROM pledges WHERE station_id = ? AND status = 'open' AND expires_at > ? AND ${FOR_PRICE} AND ${COUNTS} ORDER BY sats DESC, seq`)
      .all(stationId, now) as PledgeRow[];
    return rows.map(toPledge);
  }

  record(pubkey: string, now: number): PledgerRecord {
    const open = this.#db.prepare(`SELECT count(*) FROM pledges WHERE pubkey = ? AND status = 'open' AND expires_at > ? AND ${COUNTS}`).pluck().get(pubkey, now);
    const claims = this.#db
      .prepare(`SELECT count(paid_at) AS paid, coalesce(sum(paid_at IS NULL AND created_at < ?), 0) AS lapsed FROM claims WHERE pledger = ? AND reporter <> pledger AND ${CLAIM_COUNTS}`)
      .get(now - CLAIM_PAY_WINDOW_S, pubkey) as { paid: number; lapsed: number };
    return { open: open as number, ...claims, verified: this.verified(now).has(pubkey) };
  }

  /** How many rewards have been paid and with how much, and the `limit` paid last. The same ones count as in `claims`. */
  paid(limit: number): { count: number; sats: number; recent: { stationId: StationId; sats: number; paidAt: number }[] } {
    const from = `FROM claims c JOIN pledges p ON p.id = c.pledge_id WHERE c.paid_at IS NOT NULL AND c.reporter <> c.pledger AND ${CLAIM_COUNTS}`;
    const { count, sats } = this.#db.prepare(`SELECT count(*) AS count, coalesce(sum(c.sats), 0) AS sats ${from}`).get() as { count: number; sats: number };
    const recent = this.#db
      .prepare(`SELECT c.station_id AS stationId, c.sats, c.paid_at AS paidAt ${from} ORDER BY c.paid_at DESC, c.seq DESC LIMIT ?`)
      .all(limit) as { stationId: StationId; sats: number; paidAt: number }[];
    return { count, sats, recent };
  }

  /** Newest first, without those a person ended up owing themselves by moving keys or owes someone who was blocked. `points` gives a reporter's total and `nameOf` a station's name. */
  claims(side: 'pledger' | 'reporter', pubkey: string, now: number, points: (pubkey: string) => number, nameOf: (station: StationId) => string): ClaimView[] {
    // A reporter is paid the bonus when a second person later confirms the price they reported first.
    const rows = this.#db
      .prepare(`
        SELECT c.*, c.confirmed OR EXISTS (
          SELECT 1 FROM awards a
          WHERE a.report_id = c.report_id AND a.reason = 'confirmed_bonus' AND a.fuel = c.fuel AND a.payment = c.payment
        ) AS confirmed
        , p.list, CASE WHEN p.list IS NOT NULL THEN p.json END AS list_json FROM claims c JOIN pledges p ON p.id = c.pledge_id WHERE c.${side} = ? AND c.reporter <> c.pledger AND ${CLAIM_COUNTS} ORDER BY c.seq DESC LIMIT 200`)
      .all(pubkey) as (ClaimRow & { list_json: string | null })[];
    return rows.map((row) => ({
      ...toClaim(row),
      stationName: nameOf(row.station_id),
      ...(row.fuel !== null && row.payment !== null && row.mills !== null ? { price: { fuel: row.fuel, payment: row.payment, mills: row.mills, ...unitsIn(this.#countryOf(row.station_id)) } } : {}),
      confirmed: row.confirmed === 1,
      confirmedByEstablished: row.paid_at === null && row.confirmed === 1 && this.#confirmedByEstablished(row),
      reporterPoints: points(row.reporter),
      reporterEstablished: row.paid_at === null && this.isEstablished(row.reporter),
      paidAt: row.paid_at,
      status: row.paid_at !== null ? 'paid' : now - row.created_at > CLAIM_PAY_WINDOW_S ? 'lapsed' : 'unpaid',
      ...listMax(row.list_json),
    }));
  }
}

function toPledge(row: PledgeRow): Pledge {
  const event = JSON.parse(row.json) as Event;
  const tag = (name: string) => event.tags.find((t) => t[0] === name)?.[1] ?? '';
  return {
    id: row.id, pubkey: row.pubkey, createdAt: row.created_at, stationId: row.station_id, fuel: row.fuel, sats: row.sats,
    expiresAt: row.expires_at, geohash: event.tags.find((t) => t[0] === 'g' && t[1]?.length === 6)?.[1] ?? '', scorer: tag('p'), note: event.content,
    ...(isPledgeFacility(row.facility ?? undefined) ? { facility: row.facility as PledgeFacility } : {}),
  };
}

function toClaim(row: ClaimRow): PublishedClaim {
  return {
    id: row.id, createdAt: row.created_at, pledgeId: row.pledge_id, reportId: row.report_id, pledger: row.pledger,
    reporter: row.reporter, stationId: row.station_id, sats: row.sats, ...(row.list ? { list: row.list } : {}),
    ...(isPledgeFacility(row.settled ?? undefined) ? { settled: { facility: row.settled as PledgeFacility, has: row.settled_has === 1 } } : {}),
  };
}

/** The most a watch list pays at one station, from the list as it was when the reward was won */
function listMax(json: string | null): { listMaxSats?: number } {
  if (!json) return {};
  const max = (JSON.parse(json) as Event).tags.find((t) => t[0] === 'max')?.[1];
  return max && /^\d+$/.test(max) ? { listMaxSats: Number(max) } : {};
}
