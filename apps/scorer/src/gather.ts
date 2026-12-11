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
export async function gather(scorer: string, urls: string[], { allRelays = true } = {}): Promise<Event[]> {
  const events = new Map<string, Event>();
  /** The newest form of each of the scorer's lists, from whichever relay has it */
  const lists = new Map<string, Event>();
  const answered = await Promise.all(urls.map(async (url) => {
    try {
      const relay = await Relay.connect(url);
      try {
        // nostr-tools checks each signature, and that the event matches what was asked for
        for (const list of await fetchAll(relay, { kinds: [KIND_COPIED], authors: [scorer] })) {
          if (list.pubkey !== scorer || list.kind !== KIND_COPIED) continue; // whatever the relay sends
          const d = list.tags.find((t) => t[0] === 'd')?.[1] ?? '';
          const known = lists.get(d);
          if (!known || list.created_at > known.created_at) lists.set(d, list);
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
  // A relay that did not answer may have the newest form of a list, without someone who was blocked since.
  if (allRelays && answered.includes(false)) throw new Error('Not every relay answered. Try again, or pass --some-relays to go on with those that did');
  const vouched = new Set([...lists.values()].flatMap((list) => list.tags.flatMap(([name, id]) => (name === 'e' && id ? [id] : []))));
  return [...events.values()].filter((e) => vouched.has(e.id)).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const some = args.includes('--some-relays');
  const [scorer = '', ...urls] = args.filter((a) => a !== '--some-relays');
  if (!/^[0-9a-f]{64}$/.test(scorer)) throw new Error('Give the public key of the old server\'s scorer first, as 64 hex digits');
  if (some) console.error('Going on with the relays that answer. A list there may be older, and name someone who was blocked since');
  const events = await gather(scorer, urls, { allRelays: !some });
  for (const event of events) console.log(JSON.stringify(event));
  console.error(`${events.length} events`);
  process.exit(0);
}
