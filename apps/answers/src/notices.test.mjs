import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nip17 from 'nostr-tools/nip17';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { expect, test } from 'vitest';
import { FORWARD_DELAY_S, forwardDelay, makeClaimNotices, MAX_A_DAY, MAX_PER_KEY_A_DAY, noticeText, REMIND_AFTER_S } from './notices.mjs';

const keys = () => { const secret = generateSecretKey(); return { secret, pubkey: getPublicKey(secret) }; };
const project = keys();
const scorer = keys();
const pledger = keys();
const other = keys();
const NOW = 1_800_000_000;

const claimEvent = (who, at = NOW - 60) => finalizeEvent({
  kind: 3663, created_at: at, content: '',
  tags: [['e', 'a'.repeat(64), '', 'pledge'], ['e', 'b'.repeat(64), '', 'report'], ['p', who.pubkey, '', 'pledger'], ['p', other.pubkey, '', 'reporter'], ['amount', '21']],
}, scorer.secret);

function setup(claims, status = () => 'unpaid', inbox = null, forward = null) {
  const dir = mkdtempSync(join(tmpdir(), 'notices-'));
  const file = join(dir, 'notices.jsonl');
  const messageToFile = join(dir, 'message-to.jsonl');
  if (forward) writeFileSync(messageToFile, forward.map((f) => `${JSON.stringify(f)}\n`).join(''));
  const published = [];
  let clock = NOW;
  const view = (e) => ({ id: e.id, pledger: e.tags.find((t) => t[3] === 'pledger')[1], sats: 21, stationName: "Sam's Club", price: { fuel: 'regular', payment: 'credit', mills: 3099 }, status: status(e) });
  const fetch = async (url) => {
    const path = url.replace('http://scorer', '');
    if (path === '/v1/scorer') return { ok: true, json: async () => ({ pubkey: scorer.pubkey }) };
    const who = new URL(url).searchParams.get('pledger');
    return { ok: true, json: async () => claims.filter((e) => e.tags.some((t) => t[1] === who && t[3] === 'pledger')).map(view) };
  };
  const notices = makeClaimNotices({
    key: Buffer.from(project.secret).toString('hex'), scorerUrl: 'http://scorer', appUrl: 'https://app.example', file, messageToFile, fetch, now: () => clock,
    local: { query: async (f) => claims.filter((e) => f.kinds.includes(e.kind) && f.authors.includes(e.pubkey) && e.created_at >= f.since) },
    publicRelays: { query: async () => (inbox ? [finalizeEvent({ kind: 10050, created_at: NOW - 999, content: '', tags: inbox.map((r) => ['relay', r]) }, pledger.secret)] : []) },
    publishTo: async (relays, event) => { published.push({ relays, event }); return relays.slice(0, 1); },
  });
  return { notices, published, file, later: (s) => { clock += s; } };
}

test('a pledger hears once that their pledge was earned, privately, and once more two days later if it is still unpaid', async () => {
  const s = setup([claimEvent(pledger)], undefined, ['wss://inbox.example']);
  expect(await s.notices.run()).toBe(1);
  expect(await s.notices.run()).toBe(0);
  const [{ relays, event }] = s.published;
  expect(relays).toEqual(['wss://inbox.example']);
  expect(event.kind).toBe(1059);
  expect(event.pubkey).not.toBe(project.pubkey); // a gift wrap hides who sent it
  const message = nip17.unwrapEvent(event, pledger.secret);
  expect(message.pubkey).toBe(project.pubkey);
  expect(message.content).toMatch(/^Someone reported regular at \$3\.099 at Sam's Club, so the 21 sats you pledged there are now owed to them\./);
  expect(message.content).toContain('https://app.example');
  expect(statSync(s.file).mode & 0o777).toBe(0o600);
  s.later(REMIND_AFTER_S);
  expect(await s.notices.run()).toBe(1);
  expect(nip17.unwrapEvent(s.published[1].event, pledger.secret).content).toMatch(/^A reminder: .* are still owed/);
  s.later(REMIND_AFTER_S);
  expect(await s.notices.run()).toBe(0);
  expect(readFileSync(s.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).stage)).toEqual(['first', 'reminder']);
});

test('nothing goes out for a claim that was paid or lapsed, or one not signed by the scorer', async () => {
  const forged = finalizeEvent({ ...claimEvent(pledger), tags: claimEvent(pledger).tags }, other.secret);
  const s = setup([claimEvent(pledger), forged], () => 'paid');
  expect(await s.notices.run()).toBe(0);
  expect(s.published).toEqual([]);
});

test('without relays named for messages, the usual public ones are used', async () => {
  const s = setup([claimEvent(pledger)]);
  await s.notices.run();
  expect(s.published[0].relays).toContain('wss://relay.primal.net');
});

test('the message for an automatic reward from a watch list says so', () => {
  expect(noticeText({ sats: 31, stationName: 'Shell', price: { fuel: 'diesel', mills: 3799 }, listMaxSats: 100 }, 'https://a.example')).toMatch(/the automatic reward on your watch list \(31 sats\)/);
});

test('someone who chose another key for messages gets them there, hours later, and the record does not say where', async () => {
  const inbox = keys();
  const claim = claimEvent(pledger);
  const s = setup([claim], undefined, null, [{ at: NOW - 999, pubkey: pledger.pubkey, to: inbox.pubkey }]);
  expect(await s.notices.run()).toBe(0); // too soon after the claim
  const delay = forwardDelay(claim.id);
  expect(delay).toBeGreaterThanOrEqual(FORWARD_DELAY_S[0]);
  expect(delay).toBeLessThan(FORWARD_DELAY_S[1]);
  s.later(delay);
  expect(await s.notices.run()).toBe(1);
  const message = nip17.unwrapEvent(s.published[0].event, inbox.secret);
  expect(message.content).toContain("Sam's Club");
  expect(() => nip17.unwrapEvent(s.published[0].event, pledger.secret)).toThrow();
  const kept = readFileSync(s.file, 'utf8');
  expect(kept).not.toContain(inbox.pubkey);
  expect(kept).not.toContain(pledger.pubkey);
});

test('clearing the other key sends messages to the key that pledged again, at once', async () => {
  const s = setup([claimEvent(pledger)], undefined, null, [{ at: 1, pubkey: pledger.pubkey, to: other.pubkey }, { at: 2, pubkey: pledger.pubkey, to: null }]);
  expect(await s.notices.run()).toBe(1);
  expect(nip17.unwrapEvent(s.published[0].event, pledger.secret).content).toContain('21 sats');
});

test('a Canadian price is told in cents a litre', () => {
  const claim = { sats: 21, stationName: 'Example Gas', price: { fuel: 'regular', mills: 1599, currency: 'CAD', unit: 'l' } };
  expect(noticeText(claim, 'https://app.example')).toMatch(/^Someone reported regular at 159\.9¢\/L at Example Gas/);
});

test('nobody gets more than a few messages a day, however many pledgers name their key', async () => {
  const pledgers = Array.from({ length: MAX_PER_KEY_A_DAY + 3 }, keys);
  const target = keys();
  const s = setup(pledgers.map((p) => claimEvent(p)), undefined, null, pledgers.map((p) => ({ pubkey: p.pubkey, to: target.pubkey })));
  s.later(FORWARD_DELAY_S[1]);
  expect(await s.notices.run()).toBe(MAX_PER_KEY_A_DAY);
  expect(await s.notices.run()).toBe(0);
  s.later(24 * 3600 + 1);
  expect(await s.notices.run()).toBe(3);
});

test('the account sends no more than so many messages in a day in all', async () => {
  const pledgers = Array.from({ length: 3 }, keys);
  const s = setup(pledgers.map((p) => claimEvent(p)));
  writeFileSync(s.file, Array.from({ length: MAX_A_DAY - 2 }, (_, i) => `${JSON.stringify({ at: NOW - 60, claim: String(i), stage: 'first', relays: 1 })}\n`).join(''));
  expect(await s.notices.run()).toBe(2);
  expect(await s.notices.run()).toBe(0);
  s.later(24 * 3600);
  expect(await s.notices.run()).toBe(1);
});
