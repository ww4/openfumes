import { describePrice } from '@openfumes/protocol';
import { config } from '../config.js';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import type { ReportDraft } from '../outbox/outbox.js';
import { publishTo } from '../outbox/publish.js';
import { findWriteRelays } from '../relay/profile.js';

/** What a shared report looks like in a feed. */
export function shareText({ stationName, place, prices }: Pick<ReportDraft, 'stationName' | 'place' | 'prices'>, url: string | null): string {
  const station = [stationName ?? 'a gas station', place && `(${place})`].filter(Boolean).join(' ');
  const lines = [
    `⛽ Just updated the ${prices.length === 1 ? 'price' : 'prices'} at ${station}`,
    '',
    ...prices.map(describePrice),
    '',
    '#OpenFumes #gasprices',
  ];
  return [...lines, ...(url ? [url] : [])].join('\n');
}

/**
 * Post a report to the person's own Nostr feed, as an ordinary note that every Nostr app shows. Goes to the relays
 * they post to, where their followers look. Throws when none takes it.
 */
export async function shareReport(identity: Identity, draft: ReportDraft): Promise<void> {
  const note = await identity.sign({
    kind: 1,
    created_at: unixNow(),
    content: shareText(draft, config.publicUrl),
    tags: [['t', 'openfumes'], ['t', 'gasprices'], ['client', 'openfumes'], ...(config.publicUrl ? [['r', config.publicUrl]] : [])],
  });
  const relays = [...new Set([...(await findWriteRelays(identity.pubkey)), ...config.profileRelayUrls])];
  if (!(await publishTo(relays, note))) throw new Error('No relay took the post');
}
