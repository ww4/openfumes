import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide, limiter } from './write-policy.mjs';

const SCORER = 'f'.repeat(64);
const NOW = 1796850000;
const request = (kind, over = {}) => ({
  type: 'new', receivedAt: NOW, sourceType: 'IP4', sourceInfo: '127.0.0.1',
  event: { id: '1'.repeat(64), pubkey: 'a'.repeat(64), kind, created_at: NOW, tags: kind === 1575 ? [['p', SCORER, '', 'scorer']] : [], ...over.event }, ...over.request,
});
const action = (req) => decide(req, SCORER).action;

test('anyone may send reports, names, pledges, deletions, profiles and zap receipts', () => {
  for (const kind of [1573, 1575, 1577, 1578, 1579, 5, 0, 9735]) assert.equal(action(request(kind)), 'accept', String(kind));
});

test('only the scorer may publish points, claims and station prices', () => {
  for (const kind of [1574, 1576, 31573]) {
    assert.equal(action(request(kind)), 'reject');
    assert.equal(action(request(kind, { event: { pubkey: SCORER } })), 'accept');
  }
});

test('every other kind is refused, even from the scorer', () => {
  for (const kind of [1, 4, 1580, 9734, 30023]) {
    assert.equal(action(request(kind)), 'reject');
    assert.equal(action(request(kind, { event: { pubkey: SCORER } })), 'reject');
  }
});

test('a report or a pledge must be dated within 10 minutes of when it arrives', () => {
  for (const [offset, expected] of [[-601, 'reject'], [-600, 'accept'], [600, 'accept'], [601, 'reject']]) {
    for (const kind of [1573, 1575, 1577, 1578, 1579]) assert.equal(action(request(kind, { event: { created_at: NOW + offset } })), expected, `${kind} ${offset}`);
  }
});

test('a pledge must name the scorer of this relay, so that no other server picks a winner too', () => {
  const pledge = (...tags) => decide(request(1575, { event: { tags } }), SCORER);
  assert.equal(pledge(['p', SCORER, '', 'scorer']).action, 'accept');
  assert.match(pledge(['p', 'e'.repeat(64), '', 'scorer']).msg, /another server/);
  assert.match(pledge(['p', SCORER], ['p', 'e'.repeat(64)]).msg, /another server/);
  assert.match(pledge().msg, /out of date/);
  // From a backup made before pledges named a scorer.
  assert.equal(action(request(1575, { event: { tags: [] }, request: { sourceType: 'Import' } })), 'accept');
});

test('a zap request is taken only when it pays a claim', () => {
  assert.equal(action(request(9734, { event: { tags: [['k', '1576']] } })), 'accept');
  assert.equal(action(request(9734, { event: { tags: [['k', '1']] } })), 'reject');
});

test('the scorer may publish awards for older reports, as it does after downtime', () => {
  assert.equal(action(request(1574, { event: { pubkey: SCORER, created_at: NOW - 90_000 } })), 'accept');
});

test('an operator may import old reports', () => {
  assert.equal(action(request(1573, { event: { created_at: 1 }, request: { sourceType: 'Import' } })), 'accept');
});

test('one address may send only so many events, and the scorer any number', () => {
  const isAllowed = limiter(2, 600);
  const from = (sourceInfo, over = {}) => isAllowed(request(1573, { request: { sourceInfo, ...over } }));
  assert.deepEqual([from('1.1.1.1'), from('1.1.1.1'), from('1.1.1.1')], [true, true, false]);
  assert.equal(from('2.2.2.2'), true);
  assert.equal(isAllowed(request(1574, { request: { sourceInfo: '1.1.1.1' } })), true);
  assert.equal(from('1.1.1.1', { sourceType: 'Import' }), true);
  assert.equal(from('1.1.1.1', { receivedAt: NOW + 600 }), true);
});

test('addresses in one IPv6 network count together', () => {
  const isAllowed = limiter(1, 600);
  const from = (sourceInfo) => isAllowed(request(1573, { request: { sourceInfo, sourceType: 'IP6' } }));
  assert.deepEqual([from('2001:db8:1:2:a::1'), from('2001:db8:1:2:b::2'), from('2001:db8:1:3::1')], [true, false, true]);
});

const script = fileURLToPath(new URL('./write-policy.mjs', import.meta.url));

test('answers one line per request, with the event id, when started through a link', async () => {
  const link = join(mkdtempSync(join(tmpdir(), 'openfumes-')), 'policy.mjs');
  symlinkSync(script, link);
  const child = spawn(process.execPath, ['--jitless', link], { env: { SCORER_PUBKEY: SCORER } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(`${JSON.stringify(request(1573))}\n`);
  assert.deepEqual(JSON.parse((await lines.next()).value), { id: '1'.repeat(64), action: 'accept' });
  child.stdin.write(`${JSON.stringify(request(1))}\n`);
  const refused = JSON.parse((await lines.next()).value);
  assert.equal(refused.action, 'reject');
  assert.match(refused.msg, /^blocked: /);
  child.stdin.end();
  await once(child, 'exit');
});

test('refuses to start without the scorer key', async () => {
  const child = spawn(process.execPath, [script], { env: {}, stdio: 'ignore' });
  const [code] = await once(child, 'exit');
  assert.notEqual(code, 0);
});
