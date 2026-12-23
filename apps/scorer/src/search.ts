import type { Station } from '@openfumes/scoring';

/** Lower case, accents and punctuation gone, `&` as "and", so "Love's" finds "Loves" and "Exit 9 Travel Plaza" finds "exit 9 travel plaza". */
export function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

interface Entry { station: Station; text: string; name: string }

/**
 * Finds stations by what they are called: their name, the name a store list gives a station OpenStreetMap has none for,
 * their brand, address, the chain whose list has them, and names drivers agreed on. Every word asked
 * for has to be there, at the start of a word, so "pilot" finds "Pilot Travel Center" and not "Copilot". The nearer to
 * `near` the better, and a name that starts with what was asked comes first.
 */
export class StationSearch {
  readonly #entries: Entry[];

  constructor(stations: Iterable<Station>) {
    this.#entries = [];
    for (const station of stations) {
      if (station.gone !== undefined || station.partOf) continue;
      const parts = [station.name, station.listedAs?.name, station.brand, station.address, station.chain?.chain].filter((p): p is string => Boolean(p));
      this.#entries.push({ station, text: ` ${normalize(parts.join(' '))}`, name: normalize(station.listedAs?.name ?? station.name) });
    }
  }

  /** `agreed` are names that drivers agreed on, which count beside the station's own. Only stations that `shows` allows are found. */
  find(query: string, near: [lon: number, lat: number] | null, limit: number, agreed: readonly { id: string; name: string }[] = [], shows: (station: Station) => boolean = () => true): Station[] {
    const words = normalize(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const extra = new Map(agreed.map(({ id, name }) => [id, normalize(name)]));
    const found: { station: Station; rank: number }[] = [];
    for (const entry of this.#entries) {
      if (!shows(entry.station)) continue;
      const also = extra.get(entry.station.id);
      const text = also ? `${entry.text} ${also}` : entry.text;
      if (!words.every((w) => text.includes(` ${w}`))) continue;
      const startsWith = entry.name.startsWith(words.join(' ')) || also?.startsWith(words.join(' ')) ? 0 : 1;
      const away = near ? Math.hypot((entry.station.lon - near[0]) * Math.cos((near[1] * Math.PI) / 180), entry.station.lat - near[1]) : 0;
      // Within about 50 km, a name that starts with the words wins; farther than that, nearness does.
      found.push({ station: entry.station, rank: away + startsWith * 0.5 });
    }
    return found.sort((a, b) => a.rank - b.rank).slice(0, limit).map((f) => f.station);
  }
}
