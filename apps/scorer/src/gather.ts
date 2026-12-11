import { KIND_CHARGE_REPORT, KIND_COPIED, KIND_FACILITIES, KIND_MOVE, KIND_PLEDGE, KIND_REPORT, KIND_STATION_NAME, parseChargeReport, parseFacilities, parseMove, parsePledge, parseReport, parseStationName, TOPIC } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import { pathToFileURL } from 'node:url';
import { Relay } from './nostr.js';
import { fetchAll } from './subscribe.js';

// Collects what people sent to OpenFumes from public relays, as lines for `strfry import`, to start again without this
// server's data. Only what the old server's scorer listed as accepted and copied counts, because anyone can send events
// with a made-up date to a public relay. docs/runbook.md says how.
//   node --import tsx src/gather.ts <scorer's public key> wss://relay.one wss://relay.two > events.jsonl

const PARSERS: Record<number, (event: Event) => { ok: boolean }> = {
  [KIND_REPORT]: parseReport, [KIND_PLEDGE]: parsePledge, [KIND_STATION_NAME]: parseStationName, [KIND_MOVE]: parseMove, [KIND_CHARGE_REPORT]: parseChargeReport, [KIND_FACILITIES]: parseFacilities,
};

/** Every event of ours on these relays that the scorer vouches for, oldest first and each once. Each must also read as ours. */
export async function gather(scorer: string, urls: string[]): Promise<Event[]> {
  const events = new Map<string, Event>();
  const vouched = new Set<string>();
  const answered = await Promise.all(urls.map(async (url) => {
    try {
      const relay = await Relay.connect(url);
      try {
        // nostr-tools checks each signature, and that the event matches what was asked for
        for (const list of await fetchAll(relay, { kinds: [KIND_COPIED], authors: [scorer] })) {
          if (list.pubkey !== scorer || list.kind !== KIND_COPIED) continue; // whatever the relay sends
          for (const [name, id] of list.tags) if (name === 'e' && id) vouched.add(id);
        }
        for (const kind of Object.keys(PARSERS).map(Number)) {
          for (const event of await fetchAll(relay, { kinds: [kind], '#t': [TOPIC] })) if (PARSERS[kind]!(event).ok) events.set(event.id, event);
        }
      } finally {
        relay.close();
      }
      return true;
    } catch (error) {
      console.error(`${url}: ${String(error)}`);
      return false;
    }
  }));
  if (!answered.includes(true)) throw new Error('No relay answered');
  return [...events.values()].filter((e) => vouched.has(e.id)).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [scorer = '', ...urls] = process.argv.slice(2);
  if (!/^[0-9a-f]{64}$/.test(scorer)) throw new Error('Give the public key of the old server\'s scorer first, as 64 hex digits');
  const events = await gather(scorer, urls);
  for (const event of events) console.log(JSON.stringify(event));
  console.error(`${events.length} events`);
  process.exit(0);
}
