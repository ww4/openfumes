import { KIND_CHARGE_REPORT, KIND_FACILITIES, KIND_MOVE, KIND_PLEDGE, KIND_REPORT, KIND_STATION_NAME, parseChargeReport, parseFacilities, parseMove, parsePledge, parseReport, parseStationName, TOPIC } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import { pathToFileURL } from 'node:url';
import { Relay } from './nostr.js';
import { fetchAll } from './subscribe.js';

// Collects what people sent to OpenFumes from public relays, as lines for `strfry import`, to start again without this
// server's data. docs/runbook.md says how.   node --import tsx src/gather.ts wss://relay.one wss://relay.two > events.jsonl

const PARSERS: Record<number, (event: Event) => { ok: boolean }> = {
  [KIND_REPORT]: parseReport, [KIND_PLEDGE]: parsePledge, [KIND_STATION_NAME]: parseStationName, [KIND_MOVE]: parseMove, [KIND_CHARGE_REPORT]: parseChargeReport, [KIND_FACILITIES]: parseFacilities,
};

/** Every event of ours on these relays, oldest first and each once. Other apps use the same kinds, so each must also read as ours. */
export async function gather(urls: string[]): Promise<Event[]> {
  const events = new Map<string, Event>();
  const answered = await Promise.all(urls.map(async (url) => {
    try {
      const relay = await Relay.connect(url);
      try {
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
  return [...events.values()].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const events = await gather(process.argv.slice(2));
  for (const event of events) console.log(JSON.stringify(event));
  console.error(`${events.length} events`);
  process.exit(0);
}
