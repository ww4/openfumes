// Reading from and writing to public Nostr relays, for the account that answers questions about OpenFumes.
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool';
import * as nip19 from 'nostr-tools/nip19';
import { WebSocket } from 'ws';

// Node's own WebSocket ends in a stack overflow in nostr-tools when a relay can't be reached, so the ws package is used.
useWebSocketImplementation(WebSocket);

/** Where people who ask about OpenFumes are likely to read the answer */
export const RELAYS = ['wss://relay.primal.net', 'wss://nos.lol', 'wss://relay.damus.io', 'wss://relay.ditto.pub', 'wss://nostr.mom', 'wss://offchain.pub'];

const HEX = /^[0-9a-f]{64}$/;

/** A key or an id as people paste it (npub, nprofile, note, nevent or hex), as hex. Null if it is none of these. */
export function toHex(text, want) {
  // Also a link to a post or a profile, such as njump.me/note1… or primal.net/e/nevent1…
  const value = String(text ?? '').trim().replace(/^https?:\/\/[^ ]*\/(?=(npub|nprofile|note|nevent)1)/, '').replace(/^nostr:/, '');
  if (HEX.test(value)) return value;
  try {
    const { type, data } = nip19.decode(value);
    if (want === 'pubkey' && type === 'npub') return data;
    if (want === 'pubkey' && type === 'nprofile') return data.pubkey;
    if (want === 'event' && type === 'note') return data;
    if (want === 'event' && type === 'nevent') return data.id;
  } catch { /* not bech32 */ }
  return null;
}

/** The key the setup tool stored, as bytes, and its public key. Accepts nsec or hex. */
export function readKey(text) {
  const value = String(text ?? '').trim();
  let secret;
  if (HEX.test(value)) secret = Uint8Array.from(Buffer.from(value, 'hex'));
  else {
    try {
      const { type, data } = nip19.decode(value);
      if (type === 'nsec') secret = data;
    } catch { /* said below */ }
  }
  if (!secret) throw new Error('That is not a Nostr secret key (it starts with nsec1)');
  return { secret, pubkey: getPublicKey(secret) };
}

export const npub = (hex) => nip19.npubEncode(hex);
export const note = (id) => nip19.noteEncode(id);
export const noteLink = (id) => `https://njump.me/${nip19.neventEncode({ id })}`;
export const profileLink = (pubkey) => `https://njump.me/${nip19.npubEncode(pubkey)}`;

/**
 * The reply to `event`, unsigned. A comment (kind 1111, NIP-22) gets a comment on the same thing; a note (kind 1,
 * NIP-10) gets a note in the same thread. Only the person asked is tagged, so nobody else is notified.
 */
export function replyTemplate(event, content, createdAt = Math.floor(Date.now() / 1000)) {
  if (event.kind === 1111) {
    const roots = event.tags.filter((t) => ['E', 'A', 'I', 'K', 'P'].includes(t[0]));
    return {
      kind: 1111, created_at: createdAt, content,
      tags: [...roots, ['e', event.id, '', event.pubkey], ['k', '1111'], ['p', event.pubkey]],
    };
  }
  const root = event.tags.find((t) => t[0] === 'e' && t[3] === 'root')?.[1];
  return {
    kind: 1, created_at: createdAt, content,
    tags: [root ? ['e', root, '', 'root'] : ['e', event.id, '', 'root'], ...(root ? [['e', event.id, '', 'reply']] : []), ['p', event.pubkey]],
  };
}

/** Talks to the public relays. Each call opens and closes its own connections, so nothing stays open between runs. */
export function makeRelays(relays = RELAYS) {
  return {
    async query(filter, maxWait = 15_000) {
      const pool = new SimplePool();
      try {
        const events = await pool.querySync(relays, filter, { maxWait });
        return events.filter((e) => verifyEvent(e));
      } finally {
        pool.close(relays);
      }
    },
    /** Sends a signed event, and says which relays took it. At least one has to. */
    async publish(event) {
      const pool = new SimplePool();
      try {
        const results = await Promise.allSettled(pool.publish(relays, event));
        const took = relays.filter((_, i) => results[i].status === 'fulfilled');
        if (took.length === 0) throw new Error(`No relay took it: ${results.map((r) => r.reason?.message ?? r.reason).join('; ').slice(0, 300)}`);
        return took;
      } finally {
        pool.close(relays);
      }
    },
  };
}

export const sign = (template, secret) => finalizeEvent(template, secret);
