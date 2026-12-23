import { countryOf, describePrice } from '@openfumes/protocol';
import { config } from '../config.js';
import type { ClaimView } from '@openfumes/scorer/views';
import { formatSats, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import type { ReportDraft } from '../outbox/outbox.js';
import { publishTo } from '../outbox/publish.js';
import { findWriteRelays } from '../relay/profile.js';

const HASHTAGS = '#OpenFumes #gasprices';

/** What a shared report looks like in a feed. */
export function shareText({ stationName, place, prices, country }: Pick<ReportDraft, 'stationName' | 'place' | 'prices' | 'country'>, url: string | null): string {
  const station = [stationName ?? 'a gas station', place && `(${place})`].filter(Boolean).join(' ');
  const lines = [
    `⛽ Just updated the ${prices.length === 1 ? 'price' : 'prices'} at ${station}`,
    '',
    ...prices.map((p) => describePrice(p, countryOf({ country }))),
    '',
    HASHTAGS,
  ];
  return [...lines, ...(url ? [url] : [])].join('\n');
}

/** What shared rewards look like in a feed. Not where, since that tells people where the driver was. */
export function rewardText(won: Pick<ClaimView, 'sats' | 'price'>[], url: string | null): string {
  const sats = formatSats(won.reduce((sum, c) => sum + c.sats, 0));
  const one = won.length === 1;
  // A reward can also be for what a station has, such as room for trucks.
  const what = won.every((c) => c.price) ? (one ? 'reporting a gas price' : 'reporting gas prices') : 'helping other drivers';
  return [`⚡ I just earned ${sats} for ${what} on OpenFumes`, '', HASHTAGS, ...(url ? [url] : [])].join('\n');
}

/** Post a report to the person's own Nostr feed. Throws when no relay takes it. */
export function shareReport(identity: Identity, draft: ReportDraft): Promise<void> {
  return post(identity, shareText(draft, config.publicUrl));
}

/**
 * Post to the person's own Nostr feed, as an ordinary note that every Nostr app shows. Goes to the relays they post to,
 * where their followers look. Throws when none takes it.
 */
export async function post(identity: Identity, content: string): Promise<void> {
  const note = await identity.sign({
    kind: 1,
    created_at: unixNow(),
    content,
    tags: [['t', 'openfumes'], ['t', 'gasprices'], ['client', 'openfumes'], ...(config.publicUrl ? [['r', config.publicUrl]] : [])],
  });
  const relays = [...new Set([...(await findWriteRelays(identity.pubkey)), ...config.profileRelayUrls])];
  if (!(await publishTo(relays, note))) throw new Error('No relay took the post');
}
