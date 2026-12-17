import { KIND_BOUNTY_LIST, KIND_CHARGE_REPORT, KIND_FACILITIES, KIND_MOVE, KIND_PLEDGE, KIND_REPORT, KIND_STATION_NAME } from '@openfumes/protocol';
import { BunkerSigner, createNostrConnectURI, parseBunkerInput, type BunkerPointer } from 'nostr-tools/nip46';
import { decrypt, getConversationKey } from 'nostr-tools/nip44';
import { SimplePool } from 'nostr-tools/pool';
import { generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { config } from '../config.js';

/** A connection to a signer app that holds the person's key (NIP-46) */
export interface RemoteLink {
  /** The person's key, which signs */
  pubkey: string;
  /** The key the signer app talks with, often the same */
  signer: string;
  relays: string[];
  /** Only proves to the signer app that it is talking to this browser. Useless without its approval. */
  clientKey: Uint8Array;
}

const KIND_REQUEST = 24133;
const ZAP_REQUEST = 9734;
/**
 * What the signer app is asked to sign without showing it each time. Posts, deletions and changes to the person's
 * profile are left out, so the app asks about those.
 */
const PERMISSIONS = [KIND_REPORT, KIND_STATION_NAME, KIND_FACILITIES, KIND_CHARGE_REPORT, KIND_PLEDGE, KIND_BOUNTY_LIST, KIND_MOVE, ZAP_REQUEST].map((kind) => `sign_event:${kind}`);
/** Long enough to switch to the signer app, find the account and come back */
const CONNECT_MS = 5 * 60_000;
const ANSWER_MS = 30_000;

const openPool = () => new SimplePool({ enableReconnect: true });
const about = () => ({ name: 'OpenFumes', url: location.origin });

export interface Invitation {
  /** A nostrconnect:// link, to open in a signer app or scan with one */
  uri: string;
  /** Settles once the person has approved it there */
  connected: Promise<RemoteLink>;
}

/** Invite a signer app to connect. Stops when `signal` aborts. */
export function invite(signal: AbortSignal): Invitation {
  const clientKey = generateSecretKey();
  const secret = crypto.randomUUID();
  const relays = config.signerRelayUrls;
  const uri = createNostrConnectURI({ clientPubkey: getPublicKey(clientKey), relays, secret, perms: PERMISSIONS, ...about() });
  return { uri, connected: answer(clientKey, secret, relays, signal).then((signer) => finish(clientKey, { pubkey: signer, relays, secret })) };
}

/**
 * Wait for a signer app to answer with the secret, and return its key. nostr-tools can wait too, but hears only what
 * arrives while it listens, and a phone closes this page's connections while the person is in the signer app.
 */
function answer(clientKey: Uint8Array, secret: string, relays: string[], signal: AbortSignal): Promise<string> {
  const since = Math.floor(Date.now() / 1000) - 60; // clocks differ
  return new Promise((resolve, reject) => {
    let pool: SimplePool | undefined;
    const listen = () => {
      pool?.destroy();
      pool = openPool();
      pool.subscribe(relays, { kinds: [KIND_REQUEST], '#p': [getPublicKey(clientKey)], since }, {
        onevent: (event) => { if (holdsSecret(event, clientKey, secret)) stop(() => resolve(event.pubkey)); },
      });
    };
    const back = () => { if (document.visibilityState === 'visible') listen(); };
    const abort = () => stop(() => reject(new Error('Cancelled')));
    const timer = setTimeout(() => stop(() => reject(new Error('No signer app answered'))), CONNECT_MS);
    const stop = (then: () => void) => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      signal.removeEventListener('abort', abort);
      pool?.destroy();
      then();
    };
    if (signal.aborted) return abort();
    document.addEventListener('visibilitychange', back);
    signal.addEventListener('abort', abort);
    listen();
  });
}

function holdsSecret(event: Event, clientKey: Uint8Array, secret: string): boolean {
  try {
    return (JSON.parse(decrypt(event.content, getConversationKey(clientKey, event.pubkey))) as { result?: unknown }).result === secret;
  } catch {
    return false; // anyone can send to this key
  }
}

/** Connect with a bunker:// link copied from a signer app. `onAuth` gets a page to open if the signer wants one. */
export async function connectByLink(text: string, onAuth: (url: string) => void): Promise<RemoteLink> {
  const pointer = /^bunker:\/\//.test(text.trim()) ? await parseBunkerInput(text.trim()) : null;
  const relays = pointer?.relays.filter((url) => /^wss?:\/\//.test(url)) ?? [];
  if (!pointer || relays.length === 0) throw new NotALink();
  return finish(generateSecretKey(), { ...pointer, relays }, onAuth, true);
}

export class NotALink extends Error {}

/** Ask a connected signer app who the person is and which relays it would rather use. */
async function finish(clientKey: Uint8Array, pointer: BunkerPointer, onAuth?: (url: string) => void, introduce = false): Promise<RemoteLink> {
  const pool = openPool();
  const signer = BunkerSigner.fromBunker(clientKey, pointer, {
    pool,
    timeout: ANSWER_MS,
    onauth: (url) => { if (/^https:\/\//.test(url)) onAuth?.(url); },
  });
  try {
    if (introduce) {
      await signer.sendRequest('connect', [pointer.pubkey, pointer.secret ?? '', PERMISSIONS.join(','), JSON.stringify(about())]);
    }
    const pubkey = await signer.getPublicKey();
    if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error('The signer app gave no account');
    // Many signer apps do not know this request and never answer it.
    await Promise.race([signer.switchRelays(), new Promise((r) => setTimeout(r, 2000))]);
    return { pubkey, signer: pointer.pubkey, relays: signer.bp.relays, clientKey };
  } finally {
    await signer.close();
    pool.destroy();
  }
}

let open: { client: string; signer: BunkerSigner; pool: SimplePool } | null = null;

function connection(link: RemoteLink): BunkerSigner {
  const client = getPublicKey(link.clientKey);
  if (open?.client !== client) {
    drop();
    const pool = openPool();
    open = { client, pool, signer: BunkerSigner.fromBunker(link.clientKey, { pubkey: link.signer, relays: link.relays, secret: null }, { pool, timeout: ANSWER_MS }) };
  }
  return open!.signer;
}

function drop() {
  void open?.signer.close();
  open?.pool.destroy();
  open = null;
}

/** Have the signer app sign, and only as the account that was connected. */
export async function signRemotely(link: RemoteLink, template: EventTemplate): Promise<Event> {
  let event: Event;
  try {
    event = await connection(link).signEvent(template);
  } catch (error) {
    drop(); // so that the next try starts with new connections
    throw error;
  }
  if (event.pubkey !== link.pubkey) throw new Error('The signer app is on another account');
  if (event.kind !== template.kind || event.content !== template.content || JSON.stringify(event.tags) !== JSON.stringify(template.tags)) {
    throw new Error('The signer app signed something else');
  }
  return event;
}

/** Tell the signer app that this browser is done with it. It may be off, so nothing waits for the answer. */
export function disconnect(link: RemoteLink): void {
  connection(link).logout().catch(() => {}).finally(() => { if (open?.client === getPublicKey(link.clientKey)) drop(); });
}
