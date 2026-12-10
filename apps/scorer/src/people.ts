import type { Event } from 'nostr-tools/pure';

const REMEMBER_S = 3600;
/** A lookup that found nothing may have been a slow relay, so it is repeated sooner */
const REMEMBER_MISS_S = 600;
const MAX_LENGTH = 30;

/** Finds the name people use on Nostr, from their public profile (kind 0). Null when they have none. */
export type NameLookup = (pubkey: string) => Promise<string | null>;

export function makeNameLookup(deps: {
  /** The person's newest profile, with its signature checked */
  findProfile: (pubkey: string) => Promise<Event | null>;
  /** Unix seconds */
  now: () => number;
}): NameLookup {
  const known = new Map<string, { name: Promise<string | null>; until: number }>();
  return (pubkey) => {
    const saved = known.get(pubkey);
    if (saved && deps.now() < saved.until) return saved.name;
    const entry = {
      until: deps.now() + REMEMBER_MISS_S,
      name: deps.findProfile(pubkey).then(readName, () => null).then((name) => {
        if (name) entry.until = deps.now() + REMEMBER_S;
        return name;
      }),
    };
    known.set(pubkey, entry);
    return entry.name;
  };
}

function readName(profile: Event | null): string | null {
  if (!profile) return null;
  try {
    const { name, display_name } = (JSON.parse(profile.content) ?? {}) as { name?: unknown; display_name?: unknown };
    return cleanName(name) ?? cleanName(display_name);
  } catch {
    return null;
  }
}

/**
 * Make a name safe to show. Anyone can call themselves anything, so this takes out what could pass for part of the
 * app, such as a check mark after the name, and characters that hide or reorder text.
 */
export function cleanName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const clean = name
    .normalize('NFKC')
    .replace(/[\p{C}\p{S}\p{Extended_Pictographic}\p{Variation_Selector}\u2028\u2029]/gu, (c) => (/[$+<=>^`|~]/.test(c) ? c : ''))
    .replace(/\s+/g, ' ')
    .trim();
  const letters = [...clean];
  const short = letters.length > MAX_LENGTH ? `${letters.slice(0, MAX_LENGTH - 1).join('').trim()}…` : clean;
  return short || null;
}
