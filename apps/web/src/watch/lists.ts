import type { StationId } from '@openfumes/protocol';
import { useSyncExternalStore } from 'react';
import { loadSetting, saveSetting } from '../settings.js';

/** A station on a watch list, with what is needed to show it without asking the server */
export interface WatchedStation {
  id: StationId;
  name: string;
  lat: number;
  lon: number;
}

export interface WatchList {
  /** Also the list's d tag once it has a reward */
  id: string;
  name: string;
  stations: WatchedStation[];
  reward: {
    on: boolean;
    /** The most the list pays in a calendar month */
    capSats: number;
    /** When the reward was turned on, or null while it is off */
    since: number | null;
    /** `created_at` of the last list event sent, since a newer one must have a later time */
    sentAt: number;
  };
}

/** What every list of this person pays, set once for all of them */
export interface RewardTerms {
  startSats: number;
  dailySats: number;
  maxSats: number;
  afterDays: number;
}

export const DEFAULT_TERMS: RewardTerms = { startSats: 21, dailySats: 10, maxSats: 210, afterDays: 3 };
export const DEFAULT_CAP_SATS = 2100;
export const MAX_STATIONS = 500;
export const MAX_REWARD_LISTS = 20;

const LISTS = 'watch-lists';
const TERMS = 'reward-terms';

let lists: WatchList[] = read();
const listeners = new Set<() => void>();

function read(): WatchList[] {
  try {
    const saved = JSON.parse(loadSetting(LISTS) ?? '[]') as WatchList[];
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function getLists(): WatchList[] {
  return lists;
}

export function setLists(next: WatchList[]): void {
  lists = next;
  saveSetting(LISTS, JSON.stringify(next));
  for (const tell of listeners) tell();
}

export function changeList(id: string, change: (list: WatchList) => WatchList): WatchList | null {
  let changed: WatchList | null = null;
  setLists(lists.map((l) => (l.id === id ? (changed = change(l)) : l)));
  return changed;
}

/** This person's watch lists, kept on this device, updated wherever they change */
export function useLists(): WatchList[] {
  return useSyncExternalStore(
    (tell) => { listeners.add(tell); return () => listeners.delete(tell); },
    () => lists,
  );
}

export function newList(name: string, stations: WatchedStation[] = []): WatchList {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const list: WatchList = { id, name, stations, reward: { on: false, capSats: DEFAULT_CAP_SATS, since: null, sentAt: 0 } };
  setLists([...lists, list]);
  return list;
}

/** Add stations that are not on the list yet, up to the most a list can have. How many were added. */
export function addStations(list: WatchList, stations: WatchedStation[]): { list: WatchList; added: number } {
  const have = new Set(list.stations.map((s) => s.id));
  const fresh = stations.filter((s) => !have.has(s.id) && have.add(s.id)).slice(0, MAX_STATIONS - list.stations.length);
  return { list: { ...list, stations: [...list.stations, ...fresh.map(({ id, name, lat, lon }) => ({ id, name, lat, lon }))] }, added: fresh.length };
}

export function loadTerms(): RewardTerms {
  try {
    const saved = JSON.parse(loadSetting(TERMS) ?? 'null') as Partial<RewardTerms> | null;
    const whole = (n: unknown, fallback: number) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : fallback);
    return {
      startSats: whole(saved?.startSats, DEFAULT_TERMS.startSats),
      dailySats: whole(saved?.dailySats, DEFAULT_TERMS.dailySats),
      maxSats: whole(saved?.maxSats, DEFAULT_TERMS.maxSats),
      afterDays: whole(saved?.afterDays, DEFAULT_TERMS.afterDays),
    };
  } catch {
    return DEFAULT_TERMS;
  }
}

export function saveTerms(terms: RewardTerms): void {
  saveSetting(TERMS, JSON.stringify(terms));
}
