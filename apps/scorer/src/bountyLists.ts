import { bountyAt, bountyListAddress, monthStart, parseBountyList, type BountyList, type StationId } from '@openfumes/protocol';
import { BOUNTY_LISTS_PER_PERSON, judgeBountyList, type ScoringContext } from '@openfumes/scoring';
import { createHash } from 'node:crypto';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';

const BLOCKED = '(SELECT id FROM blocked)';

/** The newest price at a station: when it was reported and in what report. Null when it has none. */
export type LastPrice = { at: number; reportId: string } | null;

/** What one list offers at one station right now */
export interface BountyOffer {
  list: BountyList;
  address: string;
  /** The owner's key as it is now */
  owner: string;
  sats: number;
  /**
   * Stands in for a pledge id in the claim, the same for the whole time the station goes without a price, so that a
   * list pays once for each such time.
   */
  bountyId: string;
  json: string;
}

/**
 * Lists of stations whose owners pay an automatic reward, rising each day, for a price after some days without one. Only
 * the newest event for each list counts. What a list pays is worked out when a report comes, from the station's last price.
 */
export class BountyBook {
  readonly #db: Db;
  readonly #ctx: ScoringContext;
  /**
   * Each stored list as read from its event, by the event's id. Its signature was checked before it was stored, and
   * checking it again takes about a millisecond, which with a few hundred lists is too long for every look at the map.
   */
  readonly #read = new Map<string, BountyList | null>();

  constructor(db: Db, ctx: ScoringContext) {
    this.#db = db;
    this.#ctx = ctx;
  }

  #list(id: string, json: string): BountyList | null {
    let list = this.#read.get(id);
    if (list === undefined) {
      const parsed = parseBountyList(JSON.parse(json) as Event);
      list = parsed.ok ? parsed.value : null;
      // Lists are replaced now and then. Starting over is cheaper than keeping track of which are gone.
      if (this.#read.size >= 10_000) this.#read.clear();
      this.#read.set(id, list);
    }
    return list;
  }

  has(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM bounty_lists WHERE id = ?').get(id) !== undefined;
  }

  /**
   * Store a list for the key its owner uses now, in place of an older one with the same d tag. False if it is malformed,
   * outside the limits, older than the one stored, or one too many for its owner.
   */
  add(event: Event, owner = event.pubkey): boolean {
    const parsed = parseBountyList(event);
    if (!parsed.ok || judgeBountyList(parsed.value, this.#ctx)) return false;
    const list = parsed.value;
    const address = bountyListAddress(list);
    const stored = this.#db.prepare('SELECT id, created_at FROM bounty_lists WHERE address = ?').get(address) as { id: string; created_at: number } | undefined;
    // NIP-01: the newest counts, and of two at the same second, the lower id.
    if (stored && (stored.created_at > list.createdAt || (stored.created_at === list.createdAt && stored.id <= list.id))) return false;
    if (list.stations.length > 0) {
      const others = this.#db
        .prepare("SELECT count(*) FROM bounty_lists WHERE owner = ? AND address <> ? AND stations > 0")
        .pluck()
        .get(owner, address) as number;
      if (others >= BOUNTY_LISTS_PER_PERSON) return false;
    }
    this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM bounty_list_stations WHERE address = ?').run(address);
      this.#db.prepare('DELETE FROM bounty_lists WHERE address = ?').run(address);
      this.#db
        .prepare('INSERT INTO bounty_lists (address, id, owner, created_at, stations, json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(address, list.id, owner, list.createdAt, list.stations.length, JSON.stringify(event));
      const at = this.#db.prepare('INSERT INTO bounty_list_stations (address, station_id) VALUES (?, ?)');
      for (const station of list.stations) at.run(address, station);
    })();
    return true;
  }

  /** The lists that are on at a station, leaving out blocked owners and events */
  #listsAt(stationId: StationId): { address: string; id: string; owner: string; json: string }[] {
    return this.#db
      .prepare(`
        SELECT l.address, l.id, l.owner, l.json FROM bounty_list_stations s JOIN bounty_lists l ON l.address = s.address
        WHERE s.station_id = ? AND l.id NOT IN ${BLOCKED} AND l.owner NOT IN ${BLOCKED}`)
      .all(stationId) as { address: string; id: string; owner: string; json: string }[];
  }

  /**
   * What a list has spent this calendar month: the claims on it, paid or not. A reward that was rounded up counts as what
   * was paid, up to the most the list pays at a station: the app pays no more, and the amount is the word of the reporter's
   * wallet service.
   */
  spent(address: string, at: number, maxSats: number): number {
    return this.#db
      .prepare('SELECT coalesce(sum(max(c.sats, min(coalesce(c.paid_sats, 0), ?))), 0) FROM claims c JOIN pledges p ON p.id = c.pledge_id WHERE p.list = ? AND c.created_at >= ?')
      .pluck()
      .get(maxSats, address, monthStart(at)) as number;
  }

  /** What each list offers at a station at time `at`, leaving out lists that offer nothing. `currentKey` gives an owner's key now. */
  offers(stationId: StationId, last: LastPrice, at: number, currentKey: (key: string) => string = (k) => k): BountyOffer[] {
    return this.#listsAt(stationId).flatMap(({ address, id, owner, json }) => {
      const list = this.#list(id, json);
      if (!list) return [];
      const sats = Math.min(bountyAt(list, last?.at ?? null, at), list.capSats - this.spent(address, at, list.maxSats));
      if (sats < 1) return [];
      const bountyId = createHash('sha256').update(`${address}|${stationId}|${last?.reportId ?? 'none'}`).digest('hex');
      if (this.#db.prepare('SELECT 1 FROM pledges WHERE id = ?').get(bountyId) !== undefined) return []; // already won
      return [{ list, address, owner: currentKey(owner), sats, bountyId, json }];
    });
  }

  /**
   * What all lists together offer at each station at time `at`, for the map. `lastPriceAt` gives when a station's newest
   * price was reported. Stations where nothing is offered are left out.
   */
  offeredEverywhere(at: number, lastPriceAt: (station: StationId) => number | null): Map<StationId, number> {
    const rows = this.#db
      .prepare(`SELECT address, id, json FROM bounty_lists WHERE stations > 0 AND id NOT IN ${BLOCKED} AND owner NOT IN ${BLOCKED}`)
      .all() as { address: string; id: string; json: string }[];
    const offered = new Map<StationId, number>();
    for (const { address, id, json } of rows) {
      const list = this.#list(id, json);
      if (!list) continue;
      const left = list.capSats - this.spent(address, at, list.maxSats);
      if (left < 1) continue;
      for (const station of list.stations) {
        const sats = Math.min(bountyAt(list, lastPriceAt(station), at), left);
        if (sats > 0) offered.set(station, (offered.get(station) ?? 0) + sats);
      }
    }
    return offered;
  }

  /** One person's lists that are on, as they signed them */
  by(owner: string): BountyList[] {
    const rows = this.#db.prepare('SELECT id, json FROM bounty_lists WHERE owner = ? AND stations > 0').all(owner) as { id: string; json: string }[];
    return rows.flatMap(({ id, json }) => this.#list(id, json) ?? []);
  }
}
