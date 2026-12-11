// Publishes the price from one fill-up, the way a fuel log or an expense app would. docs/publishing-prices.md explains it.
// This file is dedicated to the public domain (CC0 1.0), so copy what you need into an app under any licence.
//
//   node publish.mjs <lat> <lon> <fuel> <dollars per gallon> [receipt]
//
// RELAY_URL and API_URL say which server. NOSTR_SECRET_KEY is the driver's key, 64 hex digits. Without it, a new one is made.
import ngeohash from 'ngeohash';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Relay, useWebSocketImplementation } from 'nostr-tools/relay';
import { WebSocket } from 'ws';

useWebSocketImplementation(WebSocket); // for Node. A browser has its own, so leave this and the import of ws out there.

const now = () => Math.floor(Date.now() / 1000);

/** The station on the server's list closest to a place, within about 300 metres. */
export async function nearestStation(apiUrl, lat, lon) {
  const d = 0.003;
  const res = await fetch(`${apiUrl}/stations?bbox=${[lon - d, lat - d, lon + d, lat + d].join(',')}`);
  if (!res.ok) throw new Error(`The station search answered ${res.status}`);
  const narrowing = Math.cos((lat * Math.PI) / 180); // a degree of longitude is shorter away from the equator
  const away = (s) => Math.hypot(s.lat - lat, (s.lon - lon) * narrowing);
  return (await res.json()).sort((a, b) => away(a) - away(b))[0] ?? null;
}

/**
 * An unsigned price report. `price` is dollars per gallon as a string, such as '2.899'. `evidence` is 'receipt' when your
 * app read the price from a receipt, and 'none' when the driver typed it. `observedAt` is when the driver was there.
 */
export function priceReport({ station, fuel, price, evidence = 'none', observedAt = now() }) {
  return {
    kind: 3660,
    created_at: now(), // when it is sent, also if the fill-up was hours ago
    content: '',
    tags: [
      ['i', station.id.replace('/', ':')],
      ['k', 'osm'],
      ['g', ngeohash.encode(station.lat, station.lon, 6)],
      ['observed_at', String(observedAt)],
      ['price', fuel, price],
      ['currency', 'USD'],
      ['unit', 'gal'],
      evidence === 'none' ? ['evidence', 'none'] : ['evidence', evidence, fuel],
      ['client', 'example-fuel-log'],
      ['t', 'openfumes'],
    ],
  };
}

/** Send a signed event to a relay. Throws with the relay's reason when it refuses. */
export async function send(relayUrl, event) {
  const relay = await Relay.connect(relayUrl);
  try {
    await relay.publish(event);
  } finally {
    relay.close();
  }
}

const [lat, lon, fuel, price, evidence] = process.argv.slice(2);
const { RELAY_URL = 'ws://127.0.0.1:17777', API_URL = 'http://127.0.0.1:14180/v1', NOSTR_SECRET_KEY } = process.env;
if (price === undefined) throw new Error('Usage: node publish.mjs <lat> <lon> <fuel> <dollars per gallon> [receipt]');

const secretKey = NOSTR_SECRET_KEY ? Uint8Array.from(Buffer.from(NOSTR_SECRET_KEY, 'hex')) : generateSecretKey();
const station = await nearestStation(API_URL, Number(lat), Number(lon));
if (!station) throw new Error('There is no station on the list within 300 metres');

const event = finalizeEvent(priceReport({ station, fuel, price, evidence }), secretKey);
await send(RELAY_URL, event);
console.log(`The relay took the report for ${station.name}:`);
console.log(JSON.stringify(event, null, 2));

// The relay only checks the kind and the date. Whether the scorer counted the price shows a moment later in the driver's total.
await new Promise((r) => setTimeout(r, 1000));
const { accepted, points } = await (await fetch(`${API_URL}/reporters/${getPublicKey(secretKey)}`)).json();
console.log(`This driver has ${accepted} accepted reports and ${points} points.`);
