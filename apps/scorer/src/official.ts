import type { Fuel, StationId } from '@openfumes/protocol';
import { ABS_LIMITS_MILLS, matchOfficial, type OfficialStation, type Station } from '@openfumes/scoring';
import type { Db } from './db.js';

// Quebec's official prices: what each station there charged at 7 in the morning, from the Régie de l'énergie, under CC BY
// 4.0. https://www.donneesquebec.ca/recherche/dataset/reqc-prix
//
// They are the government's word and not a driver's, so they stay apart from reports everywhere: they are not signed, not
// published, not exported, earn nothing and win nothing, and scoring does not know them. The one thing they change is when a
// watch list's automatic reward is offered, since that is for a price that nobody has.

export const OFFICIAL_SOURCE = "Régie de l'énergie";
/** What the Régie calls super is unleaded gas of 91 octane, by its own guide, which is our premium. */
const COLUMNS: [column: string, fuel: Fuel][] = [['prix_regulier', 'regular'], ['prix_super', 'premium'], ['prix_diesel', 'diesel']];
/** The hour that the prices are of, on Quebec's clock */
const HOUR = 7;
/** A day counts for rewards from this hour, or from when it came if that is later, so that a few minutes make no difference */
const REWARD_HOUR = 9;
/** The new day is published around 8. */
const LOOK_FROM = { hour: 8, minute: 10 };
const ZONE = 'America/Toronto';
const DAY_S = 86_400;
const USER_AGENT = 'OpenFumes (https://openfumes.org)';

/** A day with fewer or more stations than this is not the list we know. There were 2,502 in December 2026. */
const STATIONS = { least: 1500, most: 5000 };
/** Nor is one that lost this many since the day before, or where the usual price moved this much */
const MIN_KEPT = 0.7;
const MAX_MOVE = 0.3;
/** After this many days without a good one, the last is too old to judge the next by */
const COMPARE_DAYS = 7;

const onClock = (at: number) => Object.fromEntries(
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(at * 1000).map(({ type, value }) => [type, value]),
) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>;

/** The date in Quebec at a moment, such as `2026-12-23` */
export function quebecDate(at: number): string {
  const { year, month, day } = onClock(at);
  return `${year}-${month}-${day}`;
}

/** The moment when clocks in Quebec show a time in the morning of a date, in summer time or not */
export function quebecTime(date: string, hour: number, minute = 0): number {
  const guess = Date.parse(`${date}T00:00:00Z`) / 1000 + hour * 3600 + minute * 60;
  // How far behind Greenwich the clocks are then: 4 or 5 hours. Neither change of the clocks is after 3 in the morning.
  const noon = Date.parse(`${date}T17:00:00Z`) / 1000;
  return guess + (17 - Number(onClock(noon).hour)) * 3600;
}

interface Row { [column: string]: unknown }

/** One day of the list. Throws when it does not look like the list we know. A price that cannot be right is left out by itself. */
export function parseDay(rows: Row[], date: string): OfficialStation[] {
  const [low, high] = ABS_LIMITS_MILLS.CA;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const place = (v: unknown, from: number, to: number) => (v !== null && v !== '' && Number(v) >= from && Number(v) <= to ? Number(v) : null);
  let given = 0;
  let good = 0;
  const stations = rows.map((row): OfficialStation => {
    if (row.date_releve !== date) throw new Error(`a row is of ${String(row.date_releve)}, not ${date}`);
    if (!Number.isInteger(Number(row.gas_station_id)) || row.gas_station_id === null) throw new Error('a row has no station');
    const prices: OfficialStation['prices'] = {};
    for (const [column, fuel] of COLUMNS) {
      if (!(column in row)) throw new Error(`there is no ${column}`);
      if (row[column] === null || row[column] === '') continue;
      given++;
      const mills = Math.round(Number(row[column]) * 10);
      if (!(mills >= low && mills <= high)) continue;
      good++;
      prices[fuel] = mills;
    }
    const [lat, lon] = [place(row.latitude, 44, 63), place(row.longitude, -80, -57)];
    return {
      ref: String(row.gas_station_id), name: text(row.nom_station), brand: text(row.banniere) || null, address: text(row.adresse),
      lat: lon === null ? null : lat, lon: lat === null ? null : lon, prices,
    };
  });
  if (stations.length < STATIONS.least || stations.length > STATIONS.most) throw new Error(`it has ${stations.length} stations`);
  if (new Set(stations.map((s) => s.ref)).size !== stations.length) throw new Error('a station is there twice');
  if (given === 0 || good < 0.98 * given) throw new Error(`only ${good} of ${given} prices are possible`);
  return stations;
}

const usual = (stations: OfficialStation[], fuel: Fuel): number | null => {
  const all = stations.flatMap((s) => s.prices[fuel] ?? []).sort((a, b) => a - b);
  return all[Math.floor(all.length / 2)] ?? null;
};

/** Throws when a day is too unlike the last good one to be believed. */
export function compareDays(next: { date: string; stations: OfficialStation[] }, last: { date: string; stations: OfficialStation[] }): void {
  if (Date.parse(next.date) - Date.parse(last.date) > COMPARE_DAYS * DAY_S * 1000) return;
  if (next.stations.length < MIN_KEPT * last.stations.length) throw new Error(`it has ${next.stations.length} stations, and the last one ${last.stations.length}`);
  for (const [, fuel] of COLUMNS) {
    const [now, before] = [usual(next.stations, fuel), usual(last.stations, fuel)];
    if (before !== null && (now === null || Math.abs(now - before) > MAX_MOVE * before)) throw new Error(`the usual price of ${fuel} went from ${before} to ${now}`);
  }
}

async function ask(url: string, query: Record<string, string>, fetchFn: typeof fetch): Promise<{ records: Row[]; total: number }> {
  const at = new URL(url);
  for (const [name, value] of Object.entries(query)) at.searchParams.set(name, value);
  const res = await fetchFn(at, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`it answered ${res.status}`);
  const { success, result } = (await res.json()) as { success?: boolean; result?: { records?: Row[]; total?: number } };
  if (!success || !Array.isArray(result?.records) || typeof result.total !== 'number') throw new Error('it gave no records');
  return { records: result.records, total: result.total };
}

/**
 * The newest day, if it is newer than the one we have, or null. The table holds two years, so the date is asked for first
 * and then that one day.
 */
export async function fetchDay(url: string, have: string | null, today: string, fetchFn: typeof fetch = fetch): Promise<{ date: string; stations: OfficialStation[] } | null> {
  const { records: [newest] } = await ask(url, { fields: 'date_releve', sort: 'date_releve desc', limit: '1' }, fetchFn);
  const date = String(newest?.date_releve ?? '');
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date > today) throw new Error(`its newest day is "${date}"`);
  if (have !== null && date <= have) return null;
  const { records, total } = await ask(url, { filters: JSON.stringify({ date_releve: date }), sort: 'gas_station_id', limit: String(STATIONS.most + 1) }, fetchFn);
  if (records.length !== total) throw new Error(`it gave ${records.length} of ${total} rows`);
  return { date, stations: parseDay(records, date) };
}

export interface OfficialPrice { fuel: Fuel; mills: number }

/** The last good day, matched to our stations, and which stations had official prices on which days. */
export class OfficialBook {
  readonly #db: Db;
  readonly #stations: ReadonlyMap<StationId, Station>;
  readonly #now: () => number;
  #day: { date: string; observedAt: number; stations: OfficialStation[] } | null = null;
  #prices = new Map<StationId, OfficialPrice[]>();

  constructor(db: Db, stations: ReadonlyMap<StationId, Station>, now: () => number) {
    this.#db = db;
    this.#stations = stations;
    this.#now = now;
    const row = db.prepare('SELECT date, json FROM official_prices').get() as { date: string; json: string } | undefined;
    // Matched again at every start, as the station list may have changed overnight.
    if (row) this.#use(row.date, JSON.parse(row.json) as OfficialStation[]);
  }

  /** The day the prices are of, or null when there are none */
  get date(): string | null {
    return this.#day?.date ?? null;
  }

  /** The official prices at a station, all of the same moment */
  at(id: StationId): { date: string; observedAt: number; prices: OfficialPrice[] } | null {
    const prices = this.#prices.get(id);
    return this.#day && prices ? { date: this.#day.date, observedAt: this.#day.observedAt, prices } : null;
  }

  /** Keep a new day in place of the last one. Throws, and keeps the last, when it is too unlike it. */
  save(date: string, stations: OfficialStation[]): void {
    if (this.#day) compareDays({ date, stations }, this.#day);
    const [last, now] = [this.#day, this.#now()];
    this.#db.transaction(() => {
      this.#db.prepare('INSERT INTO official_prices (id, date, json) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET date = excluded.date, json = excluded.json').run(date, JSON.stringify(stations));
      this.#use(date, stations);
      const before = this.#db.prepare('SELECT max(date) FROM official_days').pluck().get() as string | null;
      if (before !== null && before >= date) return; // the switch was off and on again within a day
      this.#db.prepare('INSERT INTO official_days (date, counts_from) VALUES (?, ?)').run(date, Math.max(now, quebecTime(date, REWARD_HOUR)));
      const extend = this.#db.prepare('UPDATE official_runs SET last_date = ? WHERE station_id = ? AND last_date = ?');
      const begin = this.#db.prepare('INSERT INTO official_runs (station_id, first_date, last_date) VALUES (?, ?, ?)');
      for (const id of this.#prices.keys()) if (extend.run(date, id, before).changes === 0) begin.run(id, date, date);
    })();
    console.log(`Official prices of ${date}: ${stations.length} stations, ${this.#prices.size} of them matched to ours${last ? '' : ', the first day here'}`);
  }

  /**
   * When a station last had an official price, as far as rewards go at time `at`. It comes from what is stored for good, not
   * from the prices, so that the same report at the same time always finds the same reward.
   */
  countsFrom(id: StationId, at: number): number | null {
    const row = this.#db
      .prepare(`
        WITH today AS (SELECT max(date) AS date FROM official_days WHERE counts_from <= ?)
        SELECT d.counts_from FROM official_runs r, today t JOIN official_days d ON d.date = min(r.last_date, t.date)
        WHERE r.station_id = ? AND r.first_date <= t.date ORDER BY d.date DESC LIMIT 1`)
      .pluck()
      .get(at, id) as number | undefined;
    return row ?? null;
  }

  /** Forget the prices, for when the operator turned them off. Which days there were some stays, since rewards went by it. */
  clear(): void {
    this.#db.prepare('DELETE FROM official_prices').run();
    this.#day = null;
    this.#prices = new Map();
  }

  #use(date: string, stations: OfficialStation[]): void {
    const { matched } = matchOfficial(stations, this.#stations.values());
    const pricesOf = new Map(stations.map((s) => [s.ref, s.prices]));
    this.#day = { date, observedAt: quebecTime(date, HOUR), stations };
    this.#prices = new Map([...matched].flatMap(([ref, { stationId }]): [StationId, OfficialPrice[]][] => {
      const prices = COLUMNS.flatMap(([, fuel]): OfficialPrice[] => { const mills = pricesOf.get(ref)?.[fuel]; return mills === undefined ? [] : [{ fuel, mills }]; });
      return prices.length > 0 ? [[stationId, prices]] : [];
    }));
  }
}

const FIRST_RETRY_S = 1800;
const LAST_RETRY_S = 4 * 3600;

/**
 * How long to wait before looking again. With today's prices there, until tomorrow's are due. Without them, half an hour,
 * then longer each time, up to four hours. `tries` counts the looks since the last new day.
 */
export function nextLook(now: number, have: string | null, tries: number): number {
  const today = quebecDate(now);
  const due = quebecTime(today, LOOK_FROM.hour, LOOK_FROM.minute);
  if (now < due && have !== null) return due - now;
  if (have === today) return quebecTime(quebecDate(quebecTime(today, 12) + DAY_S), LOOK_FROM.hour, LOOK_FROM.minute) - now;
  return Math.min(LAST_RETRY_S, FIRST_RETRY_S * 2 ** Math.max(0, tries - 1));
}

/** Look for new prices now and then for as long as the scorer runs. Nothing that goes wrong here reaches anything else. */
export function followOfficial(book: OfficialBook, url: string, now: () => number, fetchFn: typeof fetch = fetch): () => void {
  let timer: NodeJS.Timeout | undefined;
  let tries = 0;
  let stopped = false;
  const look = async () => {
    try {
      const day = await fetchDay(url, book.date, quebecDate(now()), fetchFn);
      if (day) {
        book.save(day.date, day.stations);
        tries = 0;
      }
    } catch (error) {
      console.error(`Official prices from ${new URL(url).hostname}, keeping ${book.date ? `those of ${book.date}` : 'none'}:`, error instanceof Error ? error.message : error);
    }
    tries++;
    // A few minutes either way, so that not every copy of OpenFumes asks at the same second.
    if (!stopped) timer = setTimeout(() => void look(), (nextLook(now(), book.date, tries) + Math.random() * 300) * 1000).unref();
  };
  void look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
