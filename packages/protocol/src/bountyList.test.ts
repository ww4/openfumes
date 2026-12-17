import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bountyAt, bountyListAddress, buildBountyListTemplate, monthStart, parseBountyList } from './index.js';

const sk = generateSecretKey();
const DAY = 86_400;
const input = {
  d: 'commute', createdAt: 1796850000, scorer: 'f'.repeat(64), stations: ['osm:node/1', 'osm:way/22'],
  startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * DAY, capSats: 5000, since: 1796800000,
};

test('parses what it builds', () => {
  const event = finalizeEvent(buildBountyListTemplate(input), sk);
  expect(event.tags).toContainEqual(['i', 'osm:way:22']);
  expect(parseBountyList(event)).toEqual({ ok: true, value: { ...input, id: event.id, pubkey: getPublicKey(sk) } });
  expect(bountyListAddress({ pubkey: 'a'.repeat(64), d: 'commute' })).toBe(`33669:${'a'.repeat(64)}:commute`);
});

test('a list with no stations is a list turned off', () => {
  const event = finalizeEvent(buildBountyListTemplate({ ...input, stations: [] }), sk);
  const parsed = parseBountyList(event);
  expect(parsed.ok && parsed.value.stations).toEqual([]);
  expect(event.tags.find((t) => t[0] === 'alt')?.[1]).toMatch(/turned off/);
});

test('refuses a station listed twice or a bad id', () => {
  expect(parseBountyList(finalizeEvent(buildBountyListTemplate({ ...input, stations: ['osm:node/1', 'osm:node/1'] }), sk)).ok).toBe(false);
  const bad = buildBountyListTemplate(input);
  bad.tags.push(['i', 'afdc:123']);
  expect(parseBountyList(finalizeEvent(bad, sk)).ok).toBe(false);
});

test('starts after the days without a price, rises each day, and stops at the most', () => {
  const list = { startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * DAY, since: 0 };
  const last = 1_000_000;
  expect(bountyAt(list, last, last + 3 * DAY - 1)).toBe(0);
  expect(bountyAt(list, last, last + 3 * DAY)).toBe(21);
  expect(bountyAt(list, last, last + 10 * DAY)).toBe(91);
  expect(bountyAt(list, last, last + 17 * DAY)).toBe(161);
  expect(bountyAt(list, last, last + 100 * DAY)).toBe(210);
});

test('counts from when the list was turned on, and at once where there never was a price', () => {
  const list = { startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * DAY, since: 5_000_000 };
  expect(bountyAt(list, 1_000_000, 5_000_000)).toBe(21);
  expect(bountyAt(list, null, 5_000_000 - 1)).toBe(0);
  expect(bountyAt(list, null, 5_000_000 + 2 * DAY)).toBe(41);
});

test('months are calendar months in UTC', () => {
  expect(monthStart(Date.UTC(2026, 11, 17, 15) / 1000)).toBe(Date.UTC(2026, 11, 1) / 1000);
});
