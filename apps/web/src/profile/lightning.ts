import type { Identity } from '../identity/identity.js';
import { config } from '../config.js';
import { unixNow } from '../format.js';
import { publishTo } from '../outbox/publish.js';
import { findProfile } from '../relay/profile.js';

/** A problem to show as it is. */
export class ProfileError extends Error {}

const ADDRESS = /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function readProfile(content: string | undefined): Record<string, unknown> {
  if (!content) return {};
  const parsed: unknown = JSON.parse(content);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
  return parsed as Record<string, unknown>;
}

/** The Lightning address in a person's Nostr profile, or null when they have none. */
export async function getLightningAddress(pubkey: string): Promise<string | null> {
  const { event } = await findProfile(pubkey);
  try {
    const { lud16 } = readProfile(event?.content);
    return typeof lud16 === 'string' && ADDRESS.test(lud16.trim()) ? lud16.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Put a Lightning address in the person's Nostr profile, keeping everything else in it. A profile is one event that
 * replaces the last, so writing without having seen the old one would erase a person's name and picture everywhere.
 */
export async function setLightningAddress(identity: Identity, address: string): Promise<void> {
  const lud16 = address.trim();
  if (!ADDRESS.test(lud16)) throw new ProfileError('Enter a Lightning address like you@wallet.com.');

  const found = await findProfile(identity.pubkey);
  if (!found.event && !identity.fresh) {
    throw new ProfileError(
      found.publicAnswers === 0
        ? 'Your Nostr profile could not be loaded, so nothing was changed. Try again when you are online.'
        : 'Your Nostr profile was not found, and saving now could erase it. Add the Lightning address in your Nostr app instead.',
    );
  }
  let profile;
  try {
    profile = readProfile(found.event?.content);
  } catch {
    throw new ProfileError('Your Nostr profile could not be read, so nothing was changed.');
  }
  const event = await identity.sign({
    kind: 0,
    created_at: Math.max(unixNow(), (found.event?.created_at ?? 0) + 1),
    tags: found.event?.tags ?? [],
    content: JSON.stringify({ ...profile, lud16 }),
  });
  // The app's relay, and wherever the old profile was. A key made here is not announced on public relays.
  if (!(await publishTo([...new Set([...config.relayUrls, ...found.relays])], event))) {
    throw new ProfileError('The server did not save it. Try again in a moment.');
  }
}

/** What a Lightning address's wallet service says about itself, or null when it did not answer usefully */
export interface AddressCheck {
  /** Whether it can take a zap, which is how rewards are paid */
  allowsNostr: boolean;
  /** The smallest payment it takes, in sats */
  minSats: number;
}

/** Ask the wallet service behind an address what it takes (LNURL-pay). Pays nothing. */
export async function checkAddress(address: string, fetchJson: (url: string) => Promise<unknown> = defaultFetch): Promise<AddressCheck | null> {
  const [user, host] = address.trim().split('@');
  if (!user || !host) return null;
  try {
    const info = (await fetchJson(`https://${host}/.well-known/lnurlp/${encodeURIComponent(user)}`)) as { allowsNostr?: unknown; minSendable?: unknown } | null;
    if (!info) return null;
    const min = typeof info.minSendable === 'number' ? Math.ceil(info.minSendable / 1000) : 1;
    return { allowsNostr: info.allowsNostr === true, minSats: min };
  } catch {
    return null;
  }
}

async function defaultFetch(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}
