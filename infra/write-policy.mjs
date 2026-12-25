#!/usr/bin/env node
// Decides which events the relay stores. strfry runs this as a plugin: one JSON request per line in, one decision out.
// https://github.com/hoytech/strfry/blob/master/docs/plugins.md
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** Reports, pledges, station names, facilities, charging prices, account moves and lists with rewards, which anyone may send if the date is right */
const DATED_KINDS = new Set([3660, 3662, 3664, 3665, 3666, 3667, 33669]);
/** Promises to pay whoever the scorer says won: a pledge, and a list with automatic rewards */
const NAMES_SCORER = new Set([3662, 33669]);
/** Says that a pledger is about to pay a claim (kind 3663), so that their other devices do not pay it too */
const ZAP_REQUEST = 9734;
const CLAIM = '3663';
/** Profiles, deletions and zap receipts, which anyone may send */
const OPEN_KINDS = new Set([0, 5, 9735]);
/** Points, claims and station prices */
const SCORER_KINDS = new Set([3661, 3663, 33660, 33668]);
/** What these events were numbered until December 2026. Only a restored backup may still bring them in. */
const OLD_KINDS = new Set([1573, 1574, 1575, 1576, 1577, 1578, 1579, 31573]);
const OUT_OF_DATE = 'invalid: this app is out of date. Close it, open it again and retry';
/** How far a report's date may be from when it arrives. The scorer trusts the relay to have checked this. */
const MAX_CLOCK_DIFFERENCE_S = 600;
/** A price report, the only kind that a one-time pass lets in from a key that is not approved */
const REPORT = 3660;
/** Events arriving over the network. The others, such as Import, are started by whoever runs the relay. */
const LIVE_SOURCES = new Set(['IP4', 'IP6']);

/** The keys and events whoever runs the relay has shut out: one on each line, then whatever notes. */
export function readBlocked(path) {
  if (!path || !existsSync(path)) return new Set();
  return new Set(readFileSync(path, 'utf8').split('\n').map((line) => line.trim().split(/\s/)[0]).filter((entry) => /^[0-9a-f]{64}$/.test(entry)));
}

/**
 * The keys approved on the admin page, read again whenever the file changes. Null when there is no list, and then
 * everyone may send. A missing file with a path set means nobody is approved yet.
 */
export function approvedKeys(path) {
  if (!path) return () => null;
  let seen = -1;
  let keys = new Set();
  return () => {
    const changed = existsSync(path) ? statSync(path).mtimeMs : 0;
    if (changed !== seen) {
      seen = changed;
      keys = readBlocked(path);
    }
    return keys;
  };
}

const NOT_APPROVED = 'restricted: OpenFumes is in beta. Ask for access in the app';

/**
 * `approved` is the set of keys that may send what drivers send, or null for anyone. An anonymous report comes from a
 * key used once, with a pass that only someone approved could get; the scorer checks the pass. Only a price report can
 * be anonymous, so a pass tag on anything else lets nobody in.
 */
export function decide({ event, receivedAt, sourceType }, scorerPubkey, blocked = new Set(), approved = null) {
  const reject = (msg) => ({ id: event.id, action: 'reject', msg });
  if (blocked.has(event.pubkey) || blocked.has(event.id)) return reject('blocked: this server does not take events from this account');
  if (approved && DATED_KINDS.has(event.kind) && LIVE_SOURCES.has(sourceType) && !approved.has(event.pubkey) && !(event.kind === REPORT && event.tags.some((t) => t[0] === 'pass'))) {
    return reject(NOT_APPROVED);
  }
  if (OLD_KINDS.has(event.kind)) {
    if (LIVE_SOURCES.has(sourceType)) return reject(OUT_OF_DATE);
  } else if (DATED_KINDS.has(event.kind)) {
    const difference = Math.abs(event.created_at - receivedAt);
    if (LIVE_SOURCES.has(sourceType) && difference > MAX_CLOCK_DIFFERENCE_S) {
      return reject('invalid: the date is more than 10 minutes off. Check your clock');
    }
    const judges = NAMES_SCORER.has(event.kind) ? event.tags.filter((t) => t[0] === 'p') : null;
    if (judges && LIVE_SOURCES.has(sourceType) && (judges.length !== 1 || judges[0][1] !== scorerPubkey)) {
      return reject(judges.length === 0 ? OUT_OF_DATE : event.kind === 3662 ? 'blocked: this pledge names another server' : 'blocked: this list names another server');
    }
  } else if (event.kind === ZAP_REQUEST) {
    if (!event.tags.some((t) => t[0] === 'k' && t[1] === CLAIM)) return reject('blocked: this relay only takes fuel price events');
  } else if (!OPEN_KINDS.has(event.kind) && !SCORER_KINDS.has(event.kind)) {
    return reject('blocked: this relay only takes fuel price events');
  } else if (SCORER_KINDS.has(event.kind) && event.pubkey !== scorerPubkey) {
    return reject('blocked: only the scorer publishes this kind');
  }
  return { id: event.id, action: 'accept' };
}

/**
 * How many events one address may send, and over what time. Phones on one mobile network can share an address, so this
 * is more than one person needs. The scorer's own events are not counted.
 */
const MAX_EVENTS = 300;
const PER_S = 600;

/** Counts what each address sends. Returns whether it may send another. */
export function limiter(maxEvents = MAX_EVENTS, perS = PER_S) {
  let started = 0;
  let counts = new Map();
  return ({ event, receivedAt, sourceType, sourceInfo }) => {
    if (!LIVE_SOURCES.has(sourceType) || SCORER_KINDS.has(event.kind)) return true;
    if (receivedAt - started >= perS) {
      started = receivedAt;
      counts = new Map();
    }
    // Someone with IPv6 has at least a /64 to themselves.
    const who = sourceType === 'IP6' ? sourceInfo.split(':').slice(0, 4).join(':') : sourceInfo;
    const count = (counts.get(who) ?? 0) + 1;
    counts.set(who, count);
    return count <= maxEvents;
  };
}

/**
 * What a key that is not approved may still send while others need approval: a profile, a deletion, a zap receipt or
 * request, and a price report with a pass. Anyone can make keys, and the relay's database has a fixed size, so these are
 * kept small and few for each address. A receipt with its invoice and request is under 2 kB, and so is a report with a pass.
 */
export const OTHERS_MAX_BYTES = 4096;
export const OTHERS_MAX_EVENTS = 60;

/** Whether an event arriving over the network is from a key that is not approved, while there is a list of those that are */
export function isFromOthers({ event, sourceType }, scorerPubkey, approved) {
  return approved !== null && LIVE_SOURCES.has(sourceType) && event.pubkey !== scorerPubkey && !approved.has(event.pubkey);
}

/** The decision for one request, with the limits on how much may come. `isAllowed` and `othersAllowed` are from `limiter`. */
export function decideWithLimits(request, scorerPubkey, blocked, approved, isAllowed, othersAllowed) {
  const decision = decide(request, scorerPubkey, blocked, approved);
  if (decision.action !== 'accept') return decision;
  const reject = (msg) => ({ id: request.event.id, action: 'reject', msg });
  if (isFromOthers(request, scorerPubkey, approved)) {
    if (JSON.stringify(request.event).length > OTHERS_MAX_BYTES) return reject('invalid: too large for an account that is not approved');
    if (!othersAllowed(request)) return reject('rate-limited: too many events. Try again in 10 minutes');
  }
  return isAllowed(request) ? decision : reject('rate-limited: too many events. Try again in 10 minutes');
}

// Compared as real paths, because a deployment runs this through a link to the current release.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const scorerPubkey = process.env.SCORER_PUBKEY ?? '';
  if (!/^[0-9a-f]{64}$/.test(scorerPubkey)) {
    console.error('SCORER_PUBKEY must be 64 hex digits');
    process.exit(1);
  }
  const isAllowed = limiter();
  const othersAllowed = limiter(OTHERS_MAX_EVENTS);
  const blocked = readBlocked(process.env.BLOCKED_PATH);
  const approved = approvedKeys(process.env.APPROVED_PATH);
  for await (const line of createInterface({ input: process.stdin })) {
    const request = JSON.parse(line);
    console.log(JSON.stringify(decideWithLimits(request, scorerPubkey, blocked, approved(), isAllowed, othersAllowed)));
  }
}
