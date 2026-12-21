import type { Station } from '@openfumes/scoring';

/** Lower case, accents and punctuation gone, `&` as "and", so "Love's" finds "Loves" and "Exit 9 Travel Plaza" finds "exit 9 travel plaza". */
export function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

interface Entry { station: Station; text: string; name: string }

/**
 * Finds stations by what they are called: their name, brand, address and the chain whose list has them. Every word asked
 * for has to be there, at the start of a word, so "pilot" finds "Pilot Travel Center" and not "Copilot". The nearer to
 * `near` the better, and a name that starts with what was asked comes first.
 */
export class StationSearch {
  readonly #entries: Entry[];

  constructor(stations: Iterable<Station>) {
    this.#entries = [];
    for (const station of stations) {
      if (station.gone !== undefined || station.partOf) continue;
      const parts = [station.name, station.brand, station.address, station.chain?.chain].filter((p): p is string => Boolean(p));
      this.#entries.push({ station, text: ` ${normalize(parts.join(' '))}`, name: normalize(station.name) });
    }
  }

  find(query: string, near: [lon: number, lat: number] | null, limit: number): Station[] {
    const words = normalize(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const found: { station: Station; rank: number }[] = [];
    for (const entry of this.#entries) {
      if (!words.every((w) => entry.text.includes(` ${w}`))) continue;
      const startsWith = entry.name.startsWith(words.join(' ')) ? 0 : 1;
      const away = near ? Math.hypot((entry.station.lon - near[0]) * Math.cos((near[1] * Math.PI) / 180), entry.station.lat - near[1]) : 0;
      // Within about 50 km, a name that starts with the words wins; farther than that, nearness does.
      found.push({ station: entry.station, rank: away + startsWith * 0.5 });
    }
    return found.sort((a, b) => a.rank - b.rank).slice(0, limit).map((f) => f.station);
  }
}
