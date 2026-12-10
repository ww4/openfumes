import { createStore, entries, get, set, delMany } from 'idb-keyval';

const store = createStore('openfumes-responses', 'responses');
const MAX_ENTRIES = 60;

export interface Entry<T> {
  data: T;
  fetchedAt: number;
}

export async function readCache<T>(key: string): Promise<Entry<T> | undefined> {
  return get<Entry<T>>(key, store).catch(() => undefined);
}

/** Remember an answer, forgetting the oldest ones. A browser that refuses storage only loses offline use. */
export async function writeCache<T>(key: string, entry: Entry<T>): Promise<void> {
  try {
    await set(key, entry, store);
    const all = await entries<string, Entry<unknown>>(store);
    if (all.length <= MAX_ENTRIES) return;
    all.sort(([, a], [, b]) => a.fetchedAt - b.fetchedAt);
    await delMany(all.slice(0, all.length - MAX_ENTRIES).map(([k]) => k), store);
  } catch (error) {
    console.warn('Could not save a response for offline use:', error);
  }
}
