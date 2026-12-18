import { get, set, update } from 'idb-keyval';
import { decode, nsecEncode } from 'nostr-tools/nip19';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import type { RemoteLink } from './remote.js';

export interface Identity {
  pubkey: string;
  source: 'local' | 'nip07' | 'remote';
  /** Made by this app, so nobody else has a profile for it. False for a key from elsewhere, or a restored one. */
  fresh: boolean;
  sign(template: EventTemplate): Promise<Event>;
}

const KEY = 'secret-key';
const IMPORTED = 'secret-key-imported';
/** Keys this browser used before, newest first. Never deleted, since each may hold someone's points. */
const EARLIER = 'secret-key-earlier';

/** Which key this browser uses. Kept, so that every tab is the same person whatever the extension does at that moment. */
type Choice = { source: 'local' } | { source: 'nip07'; pubkey: string } | ({ source: 'remote' } & RemoteLink);
const CHOICE = 'identity-choice';
/** The public half of every key this browser has used */
const USED = 'keys-used';
const EXTENSION_MS = 3000;

/**
 * The person using this browser: the account they picked when they first opened the app, the same from then on until
 * they change it. Before they pick, a key made here. The app asks first (see `hasAccount`), so that someone who already
 * uses Nostr is not handed a new account, nor asked by their extension before they know why.
 */
export async function loadIdentity(): Promise<Identity> {
  const choice = (await get<Choice>(CHOICE)) ?? (await choose({ source: 'local' }));
  const identity = choice.source === 'nip07' ? extensionIdentity(choice.pubkey) : choice.source === 'remote' ? remoteIdentity(choice) : await browserIdentity();
  await update<string[]>(USED, (used = []) => (used.includes(identity.pubkey) ? used : [...used, identity.pubkey]));
  return identity;
}

/** Whether this browser has an account: the person picked one, or used the app from before it asked. */
export async function hasAccount(): Promise<boolean> {
  return (await get(CHOICE)) !== undefined || (await get(KEY)) !== undefined;
}

/** Whether a NIP-07 extension is in this browser, waiting a moment for one that loads after the page. Asks it nothing. */
export function findExtension(ms = EXTENSION_MS): Promise<boolean> {
  return extension(ms).then(() => true, () => false);
}

/** Keep a first choice, unless another tab made one meanwhile. */
async function choose(choice: Choice): Promise<Choice> {
  await update<Choice>(CHOICE, (existing) => existing ?? choice);
  return (await get<Choice>(CHOICE))!;
}

async function browserIdentity(): Promise<Identity> {
  // One transaction, so two tabs opening at once agree on the key.
  await update<Uint8Array>(KEY, (existing) => existing ?? generateSecretKey());
  return localIdentity((await get<Uint8Array>(KEY))!, (await get(IMPORTED)) !== true);
}

/** Signs with the extension, and only as the account that was chosen. */
function extensionIdentity(pubkey: string): Identity {
  return {
    pubkey,
    source: 'nip07',
    fresh: false,
    async sign(template) {
      const event = await (await extension()).signEvent(template);
      if (event.pubkey !== pubkey) throw new Error('The Nostr extension is on another account');
      return event;
    },
  };
}

/** Signs with the person's signer app. Its code loads when something is signed, since most people never need it. */
function remoteIdentity(link: RemoteLink): Identity {
  return {
    pubkey: link.pubkey,
    source: 'remote',
    fresh: false,
    sign: async (template) => (await import('./remote.js')).signRemotely(link, template),
  };
}

/** The extension, which can appear a moment after the page does. */
async function extension(ms = EXTENSION_MS): Promise<NonNullable<typeof window.nostr>> {
  for (const end = Date.now() + ms; !window.nostr && Date.now() < end; ) await new Promise((r) => setTimeout(r, 100));
  if (!window.nostr) throw new Error('The Nostr extension is not there');
  return window.nostr;
}

/** Use the account the extension is on now. Throws, changing nothing, when it does not share it. */
export async function switchToExtension(): Promise<Identity> {
  const pubkey = await (await extension()).getPublicKey();
  return change({ source: 'nip07', pubkey });
}

/** Use the account of a signer app that has just connected. */
export function switchToRemote(link: RemoteLink): Promise<Identity> {
  return change({ source: 'remote', ...link });
}

/** Use the key kept in this browser instead of one kept elsewhere. */
export function switchToBrowserKey(): Promise<Identity> {
  return change({ source: 'local' });
}

async function change(choice: Choice): Promise<Identity> {
  const before = await get<Choice>(CHOICE);
  await set(CHOICE, choice);
  const identity = await loadIdentity();
  channel?.postMessage('changed');
  if (before?.source === 'remote') void import('./remote.js').then(({ disconnect }) => disconnect(before));
  return identity;
}

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('openfumes-identity');

/** Hear when another tab changes who this browser is. */
export function onIdentityChange(listener: () => void): () => void {
  channel?.addEventListener('message', listener);
  return () => channel?.removeEventListener('message', listener);
}

/** Every public key this browser has used, so that nobody is asked to agree with themselves. */
export async function ownKeys(): Promise<Set<string>> {
  const secret = [await get<Uint8Array>(KEY), ...((await get<Uint8Array[]>(EARLIER)) ?? [])];
  return new Set([...((await get<string[]>(USED)) ?? []), ...secret.flatMap((key) => (key ? [getPublicKey(key)] : []))]);
}

/** The local key for backup, or null when an extension or a signer app holds the key. */
export async function exportNsec(): Promise<string | null> {
  if ((await loadIdentity()).source !== 'local') return null;
  return nsecEncode((await get<Uint8Array>(KEY))!);
}

/** Replace the local key with a backup, keeping the old one aside. Throws, changing nothing, if the backup is not valid. */
export async function importNsec(nsec: string): Promise<Identity> {
  const decoded = decode(nsec.trim());
  if (decoded.type !== 'nsec') throw new Error('Not a secret key');
  const before = await get<Uint8Array>(KEY);
  if (before && getPublicKey(before) !== getPublicKey(decoded.data)) {
    await update<Uint8Array[]>(EARLIER, (keys = []) => [before, ...keys]);
  }
  await set(IMPORTED, true);
  await set(KEY, decoded.data);
  return switchToBrowserKey();
}

/** Other keys this browser has signed with, for moving what they earned to the current one. */
export async function earlierIdentities(current: Identity): Promise<Identity[]> {
  const keys = (await get<Uint8Array[]>(EARLIER)) ?? [];
  // With an extension or a signer app in charge, the key made before counts too.
  const local = await get<Uint8Array>(KEY);
  const found = new Map([...(local ? [local] : []), ...keys].map((key) => [getPublicKey(key), localIdentity(key, true)]));
  found.delete(current.pubkey);
  return [...found.values()];
}

function localIdentity(secretKey: Uint8Array, fresh: boolean): Identity {
  return { pubkey: getPublicKey(secretKey), source: 'local', fresh, sign: async (template) => finalizeEvent(template, secretKey) };
}
