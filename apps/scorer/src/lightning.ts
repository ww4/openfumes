import type { Event } from 'nostr-tools/pure';

const REMEMBER_S = 86_400;

/** The key that signs zap receipts for a person, or null when they cannot receive zaps. Throws when that is unknown. */
export type ProviderLookup = (pubkey: string) => Promise<string | null>;

export function makeProviderLookup(deps: {
  /** The person's newest profile (kind 0), with its signature checked */
  findProfile: (pubkey: string) => Promise<Event | null>;
  fetchJson: (url: string) => Promise<unknown>;
  now: () => number;
}): ProviderLookup {
  const known = new Map<string, { key: string; at: number }>();
  return async (pubkey) => {
    const saved = known.get(pubkey);
    if (saved && deps.now() - saved.at < REMEMBER_S) return saved.key;
    const url = lightningUrl(await deps.findProfile(pubkey));
    if (!url) return null;
    const { allowsNostr, nostrPubkey } = ((await deps.fetchJson(url)) ?? {}) as { allowsNostr?: unknown; nostrPubkey?: unknown };
    if (allowsNostr !== true || typeof nostrPubkey !== 'string' || !/^[0-9a-f]{64}$/.test(nostrPubkey)) return null;
    known.set(pubkey, { key: nostrPubkey, at: deps.now() });
    return nostrPubkey;
  };
}

/** Where a Lightning address such as joe@wallet.com says how to pay it (LUD-16). */
function lightningUrl(profile: Event | null): string | null {
  if (!profile) return null;
  let address: unknown;
  try {
    address = (JSON.parse(profile.content) as { lud16?: unknown } | null)?.lud16;
  } catch {
    return null;
  }
  const match = typeof address === 'string' ? /^([a-z0-9._+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(address.trim()) : null;
  return match ? `https://${match[2]!.toLowerCase()}/.well-known/lnurlp/${match[1]!.toLowerCase()}` : null;
}
