import type { PublishedClaim } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { validateZapReceipt } from './zapReceipt.js';
import { zapReceipt } from './testing.js';

const provider = generateSecretKey();
const pledger = generateSecretKey();
const claim: PublishedClaim = {
  id: 'a'.repeat(64), createdAt: 1796850000, pledgeId: 'b'.repeat(64), reportId: 'c'.repeat(64),
  pledger: getPublicKey(pledger), reporter: 'd'.repeat(64), stationId: 'osm:node/1', sats: 500,
};
const check = (receipt: Event, key = provider) => validateZapReceipt(receipt, claim, getPublicKey(key));

test('accepts a receipt for the claim', () => {
  expect(check(zapReceipt(provider, pledger, claim))).toBe(true);
});

test('anyone may pay the claim', () => {
  expect(check(zapReceipt(provider, generateSecretKey(), claim))).toBe(true);
});

test.each<[string, Event]>([
  ['for another claim', zapReceipt(provider, pledger, { ...claim, id: 'e'.repeat(64) })],
  ['for another reporter', zapReceipt(provider, pledger, { ...claim, reporter: 'e'.repeat(64) })],
  ['for a smaller invoice', zapReceipt(provider, pledger, claim, { bolt11: `lnbc210n1${'q'.repeat(60)}` })],
  ['whose request names another amount', zapReceipt(provider, pledger, claim, { amountMsat: 21_000 })],
  ['without an invoice', zapReceipt(provider, pledger, claim, { bolt11: null })],
  ['signed by someone else', zapReceipt(generateSecretKey(), pledger, claim)],
])('refuses a receipt %s', (_name, receipt) => expect(check(receipt)).toBe(false));

test('refuses a changed receipt and a request with a bad signature', () => {
  const receipt = JSON.parse(JSON.stringify(zapReceipt(provider, pledger, claim))) as Event;
  expect(check({ ...receipt, created_at: 1 })).toBe(false);
  const forge = (t: EventTemplate) => finalizeEvent(t, provider);
  const tags = receipt.tags.map((t) => (t[0] === 'description' ? ['description', t[1]!.replace(/"sig":"../, '"sig":"00')] : t));
  expect(check(forge({ kind: 9735, created_at: 1, content: '', tags }))).toBe(false);
  expect(check(forge({ kind: 9735, created_at: 1, content: '', tags: tags.map((t) => (t[0] === 'description' ? ['description', '{'] : t)) }))).toBe(false);
});
