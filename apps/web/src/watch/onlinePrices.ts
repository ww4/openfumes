import type { StationView } from '@openfumes/scorer/views';

/** With more names than this, the rest are only counted */
const MAX_NAMES = 5;

const joined = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

/** The names of stations for a sentence. Stations of a chain often share one, so a name is there once, with how many. */
export function namesOf(stations: Pick<StationView, 'name'>[]): string {
  const counts = new Map<string, number>();
  for (const { name } of stations) counts.set(name, (counts.get(name) ?? 0) + 1);
  const named = [...counts].map(([name, count]) => ({ text: count === 1 ? name : `${name} (${count})`, count }));
  if (named.length <= MAX_NAMES) return joined(named.map((n) => n.text));
  const shown = named.slice(0, MAX_NAMES - 1);
  const rest = stations.length - shown.reduce((sum, n) => sum + n.count, 0);
  return joined([...shown.map((n) => n.text), `${rest} more`]);
}

const COPIED = 'Someone could copy a price from there to earn the reward.';

/** What to know before a list with these stations pays a reward, or null when none of them posts prices online */
export function rewardWarning(stations: StationView[], total: number): string | null {
  const online = stations.filter((s) => s.pricePage);
  if (online.length === 0) return null;
  const names = namesOf(online);
  if (total === 1) return `The station on this list posts prices online: ${names}. ${COPIED}`;
  const many = online.length === total ? `All ${total} stations on this list post` : `${online.length} of these ${total} stations ${online.length === 1 ? 'posts' : 'post'}`;
  return `${many} prices online: ${names}. ${COPIED} You can take ${online.length === 1 ? 'it' : 'them'} off the list first.`;
}

/** What to know before adding stations to a list that already pays a reward, or null when none of them posts prices online */
export function addWarning(stations: StationView[]): string | null {
  const online = stations.filter((s) => s.pricePage);
  if (online.length === 0) return null;
  return `${online.length === 1 ? '1 station' : `${online.length} stations`} you can add here ${online.length === 1 ? 'posts' : 'post'} prices online: ${namesOf(online)}. ${COPIED}`;
}

/** The same for one station, on its own page */
export function pickWarning({ pricePage }: StationView): string | null {
  return pricePage ? `${pricePage.chain} posts prices for this station online. If a list has a reward on, someone could copy a price from there to earn it.` : null;
}
