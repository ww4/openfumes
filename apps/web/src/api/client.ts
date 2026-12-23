import { COUNTRIES, type Facility, type Fuel, type Plug } from '@openfumes/protocol';
import type { ActivityView, ChargerRouteView, ChargerView, ClaimView, ExchangeRateView, LeaderView, LonLat, PaidRewardsView, PastReport, PersonView, PledgerRecord, PledgeView, ReporterView, RouteView, ScorerView, StationView } from '@openfumes/scorer/views';
import { config } from '../config.js';
import { unixNow } from '../format.js';
import { readCache, writeCache } from './cache.js';
import { ASK_FOR_401, setLoginEnded } from './session.js';

export interface Cached<T> {
  data: T;
  fetchedAt: number;
  fromCache: boolean;
}

/** The server understood the request and refused it. The message is fit to show. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type Bbox = [west: number, south: number, east: number, north: number];

/** Fetch JSON that must be fresh, so never from the cache. */
export async function requestNow<T>(path: string, body?: object): Promise<T> {
  return (await request<T>(path, body, false)).data;
}

/** Answers given in place of the server's, for the example prices in the preview. Undefined is a request it cannot answer. */
let standIn: ((path: string) => unknown) | null = null;
export function answerWith(answers: ((path: string) => unknown) | null): void {
  standIn = answers;
}

/** Fetch JSON. When the network or the server fails, the last answer to the same request is used if there is one. */
async function request<T>(path: string, body?: object, cache = true): Promise<Cached<T>> {
  if (standIn) {
    const data = standIn(path);
    if (data === undefined) throw new ApiError(404, 'Not in the example');
    return { data: data as T, fetchedAt: unixNow(), fromCache: false };
  }
  const key = body ? `${path} ${JSON.stringify(body)}` : path;
  try {
    const res = await fetch(config.apiUrl + path, {
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
      // On another host, an extra header would need that host's permission.
      headers: { ...(body && { 'content-type': 'application/json' }), ...(config.apiUrl === '' && ASK_FOR_401) },
      signal: AbortSignal.timeout(20_000),
    });
    // The server itself has no logins, so this is from whatever stands in front of it.
    setLoginEnded(res.status === 401);
    if (res.status === 401) throw new Error('The login has ended');
    if (res.status >= 400 && res.status < 500) {
      const { message } = (await res.json().catch(() => ({}))) as { message?: string };
      throw new ApiError(res.status, message ?? 'The server refused the request.');
    }
    if (!res.ok) throw new Error(`The server answered ${res.status}`);
    const entry = { data: (await res.json()) as T, fetchedAt: unixNow() };
    if (cache) await writeCache(key, entry);
    return { ...entry, fromCache: false };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const saved = cache ? await readCache<T>(key) : null;
    if (saved) return { ...saved, fromCache: true };
    throw error;
  }
}

/** Write to whoever runs this copy. Throws when it did not arrive. */
export async function sendFeedback(feedback: { message: string; contact: string; device: string }): Promise<void> {
  const res = await fetch(`${config.apiUrl}/feedback`, {
    method: 'POST',
    body: JSON.stringify(feedback),
    headers: { 'content-type': 'application/json', ...(config.apiUrl === '' && ASK_FOR_401) },
    signal: AbortSignal.timeout(20_000),
  });
  setLoginEnded(res.status === 401);
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
}

/** What goes with a photo that the app read wrong: no place, time or account, only what was read and typed. */
export interface ScanReport {
  kind: 'pump' | 'sign' | 'nothing' | 'unreadable';
  /** Why the app asked: it read nothing, could not read the photo, was unsure, missed a grade, or the driver changed a price */
  why: 'nothing' | 'unreadable' | 'unsure' | 'missed' | 'changed';
  read: { fuel: Fuel; mills: number }[];
  typed: { fuel: Fuel; mills: number }[];
  /** What went wrong, when the photo could not be read at all: the reader's own message, with nothing of the photo */
  error?: string;
}

/** Send a photo the app read wrong, from a tester who chose to. Throws when it did not arrive. */
export async function sendScanPhoto(photo: Blob, about: ScanReport): Promise<void> {
  const res = await fetch(`${config.apiUrl}/scan-photo`, {
    method: 'POST',
    body: photo,
    headers: { 'content-type': 'image/jpeg', 'x-scan': JSON.stringify({ ...about, device: navigator.userAgent }), ...(config.apiUrl === '' && ASK_FOR_401) },
    signal: AbortSignal.timeout(120_000),
  });
  setLoginEnded(res.status === 401);
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
}

/** Boxes are widened to a tenth of a degree, so small pans ask the same question and can be answered offline. */
function widen([west, south, east, north]: Bbox): string {
  const down = (n: number) => Math.floor(n * 10 + 1e-6) / 10;
  const up = (n: number) => Math.ceil(n * 10 - 1e-6) / 10;
  return [down(west), down(south), up(east), up(north)].join(',');
}

/** The countries whose prices this version can show. The server leaves out stations elsewhere. */
const countries = `countries=${Object.keys(COUNTRIES).join(',')}`;

/** The areas where stations have recent prices, for the map of the whole country */
export function getActivity(): Promise<Cached<ActivityView>> {
  return request(`/v1/activity?${countries}`);
}

/** Stations in a box, or only those that have everything in `has`. */
export function getStations(bbox: Bbox, has: readonly Facility[] = []): Promise<Cached<StationView[]>> {
  return request(`/v1/stations?bbox=${widen(bbox)}&${countries}${has.length > 0 ? `&has=${has.join(',')}` : ''}`);
}

/** Which chargers a driver can use */
export interface ChargerFilter {
  plug: Plug | null;
  fast: boolean;
}

export function getChargers(bbox: Bbox, { plug, fast }: ChargerFilter): Promise<Cached<ChargerView[]>> {
  return request(`/v1/chargers?bbox=${widen(bbox)}${plug ? `&plug=${plug}` : ''}${fast ? '&fast=1' : ''}`);
}

export function getChargerRoute(from: LonLat, to: LonLat, { plug, fast }: ChargerFilter): Promise<Cached<ChargerRouteView>> {
  return request('/v1/route/chargers', { from, to, fast, ...(plug && { plug }) });
}

export function getRoute(from: LonLat, to: LonLat, fuel: Fuel, has: readonly Facility[] = []): Promise<Cached<RouteView>> {
  return request(`/v1/route?${countries}`, { from, to, fuel, ...(has.length > 0 && { has }) });
}

/** The rate for comparing prices across the border. Use `useRate`, which asks only when it is needed. */
export function getExchangeRate(): Promise<Cached<ExchangeRateView>> {
  return request('/v1/exchange-rate');
}

/** The key of this server's scorer, which a pledge has to name. */
export function getScorer(): Promise<ScorerView> {
  return requestNow('/v1/scorer');
}

export function getPledges(by: { station: string } | { pledger: string }): Promise<Cached<PledgeView[]>> {
  return request(`/v1/pledges?${new URLSearchParams(by)}&${countries}`);
}

export function getClaims(by: { pledger: string } | { reporter: string }): Promise<Cached<ClaimView[]>> {
  return request(`/v1/claims?${new URLSearchParams(by)}&${countries}`);
}

export function getPerson(pubkey: string): Promise<Cached<PersonView>> {
  return request(`/v1/people/${pubkey}`);
}

/** The people with the most points, highest first. */
export function getLeaders(): Promise<Cached<LeaderView[]>> {
  return request('/v1/leaderboard');
}

export function getPledger(pubkey: string): Promise<Cached<PledgerRecord>> {
  return request(`/v1/pledgers/${pubkey}`);
}

/** What a person last reported, newest first. */
export function getPastReports(pubkey: string): Promise<Cached<PastReport[]>> {
  return request(`/v1/reporters/${pubkey}/reports?${countries}`);
}

export function getReporter(pubkey: string): Promise<Cached<ReporterView>> {
  return request(`/v1/reporters/${pubkey}`);
}

/** Stations whose name, brand, address or chain has every word of `q`, nearest to `near` first */
export function searchStations(q: string, near: LonLat | null): Promise<Cached<StationView[]>> {
  const query = new URLSearchParams({ q, ...(near && { near: near.map((n) => n.toFixed(3)).join(',') }) });
  return request(`/v1/search?${query}&${countries}`, undefined, false);
}

/** Stations in a box that may be truck stops and still need a driver to say whether semis can fill up, most likely first */
export function getTruckQuestions(bbox: Bbox): Promise<Cached<StationView[]>> {
  return request(`/v1/truck-questions?bbox=${widen(bbox)}&${countries}`);
}

/** Rewards that were paid: how many, how much, and the last few. */
export function getPaidRewards(): Promise<Cached<PaidRewardsView>> {
  return request('/v1/rewards-paid');
}

/** Every station with sats waiting, wherever it is, verified sats first. */
export function getBounties(): Promise<Cached<StationView[]>> {
  return request(`/v1/bounties?${countries}`);
}

/** The stations with these ids, in the same order, leaving out those the server does not know */
export function getStationsById(ids: string[]): Promise<Cached<StationView[]>> {
  return request(`/v1/stations/by-id?${countries}`, { ids });
}
