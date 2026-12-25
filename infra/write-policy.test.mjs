import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { approvedKeys, decide, decideWithLimits, limiter, OTHERS_MAX_BYTES, OTHERS_MAX_EVENTS, readBlocked } from './write-policy.mjs';

const SCORER = 'f'.repeat(64);
const NOW = 1796850000;
const request = (kind, over = {}) => ({
  type: 'new', receivedAt: NOW, sourceType: 'IP4', sourceInfo: '127.0.0.1',
  event: { id: '1'.repeat(64), pubkey: 'a'.repeat(64), kind, created_at: NOW, tags: kind === 3662 ? [['p', SCORER, '', 'scorer']] : [], ...over.event }, ...over.request,
});
const action = (req) => decide(req, SCORER).action;

test('anyone may send reports, names, pledges, deletions, profiles and zap receipts', () => {
  for (const kind of [3660, 3662, 3664, 3665, 3666, 3667, 5, 0, 9735]) assert.equal(action(request(kind)), 'accept', String(kind));
});

test('only the scorer may publish points, claims and station prices', () => {
  for (const kind of [3661, 3663, 33660, 33668]) {
    assert.equal(action(request(kind)), 'reject');
    assert.equal(action(request(kind, { event: { pubkey: SCORER } })), 'accept');
  }
});

test('a blocked key or event is refused', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'blocked-')), 'blocked.txt');
  writeFileSync(file, `# spam\n${'a'.repeat(64)}  made-up prices\n\nnonsense\n${'2'.repeat(64)}\n`);
  const blocked = readBlocked(file);
  assert.equal(blocked.size, 2);
  assert.match(decide(request(3660), SCORER, blocked).msg, /^blocked: /);
  assert.equal(decide(request(3660, { event: { pubkey: 'b'.repeat(64) } }), SCORER, blocked).action, 'accept');
  assert.equal(decide(request(3664, { event: { pubkey: 'b'.repeat(64), id: '2'.repeat(64) } }), SCORER, blocked).action, 'reject');
  assert.equal(readBlocked(undefined).size + readBlocked(`${file}.missing`).size, 0);
});

test('the numbers used until December 2026 are refused with a hint, except from a backup', () => {
  for (const kind of [1573, 1574, 1575, 1576, 1577, 1578, 1579, 31573]) {
    assert.match(decide(request(kind, { event: { pubkey: SCORER } }), SCORER).msg, /out of date/);
    assert.equal(action(request(kind, { event: { created_at: 1 }, request: { sourceType: 'Import' } })), 'accept');
  }
});

test('every other kind is refused, even from the scorer', () => {
  for (const kind of [1, 4, 1580, 3668, 3669, 9734, 30023]) {
    assert.equal(action(request(kind)), 'reject');
    assert.equal(action(request(kind, { event: { pubkey: SCORER } })), 'reject');
  }
});

test('a report or a pledge must be dated within 10 minutes of when it arrives', () => {
  for (const [offset, expected] of [[-601, 'reject'], [-600, 'accept'], [600, 'accept'], [601, 'reject']]) {
    for (const kind of [3660, 3662, 3664, 3665, 3666, 3667]) assert.equal(action(request(kind, { event: { created_at: NOW + offset } })), expected, `${kind} ${offset}`);
  }
});

test('a pledge must name the scorer of this relay, so that no other server picks a winner too', () => {
  const pledge = (...tags) => decide(request(3662, { event: { tags } }), SCORER);
  assert.equal(pledge(['p', SCORER, '', 'scorer']).action, 'accept');
  assert.match(pledge(['p', 'e'.repeat(64), '', 'scorer']).msg, /another server/);
  assert.match(pledge(['p', SCORER], ['p', 'e'.repeat(64)]).msg, /another server/);
  assert.match(pledge().msg, /out of date/);
  // From a backup made before pledges named a scorer.
  assert.equal(action(request(3662, { event: { tags: [] }, request: { sourceType: 'Import' } })), 'accept');
});

test('a list with rewards must name the scorer too, and have the right date', () => {
  const list = (tags, created_at = NOW) => decide(request(33669, { event: { tags, created_at } }), SCORER);
  assert.equal(list([['d', 'x'], ['p', SCORER, '', 'scorer']]).action, 'accept');
  assert.match(list([['d', 'x'], ['p', 'e'.repeat(64), '', 'scorer']]).msg, /list names another server/);
  assert.match(list([['d', 'x'], ['p', SCORER, '', 'scorer']], NOW + 3600).msg, /Check your clock/);
});

test('a zap request is taken only when it pays a claim', () => {
  assert.equal(action(request(9734, { event: { tags: [['k', '3663']] } })), 'accept');
  assert.equal(action(request(9734, { event: { tags: [['k', '1']] } })), 'reject');
});

test('the scorer may publish awards for older reports, as it does after downtime', () => {
  assert.equal(action(request(3661, { event: { pubkey: SCORER, created_at: NOW - 90_000 } })), 'accept');
});

test('an operator may import old reports', () => {
  assert.equal(action(request(3660, { event: { created_at: 1 }, request: { sourceType: 'Import' } })), 'accept');
});

test('one address may send only so many events, and the scorer any number', () => {
  const isAllowed = limiter(2, 600);
  const from = (sourceInfo, over = {}) => isAllowed(request(3660, { request: { sourceInfo, ...over } }));
  assert.deepEqual([from('1.1.1.1'), from('1.1.1.1'), from('1.1.1.1')], [true, true, false]);
  assert.equal(from('2.2.2.2'), true);
  assert.equal(isAllowed(request(3661, { request: { sourceInfo: '1.1.1.1' } })), true);
  assert.equal(from('1.1.1.1', { sourceType: 'Import' }), true);
  assert.equal(from('1.1.1.1', { receivedAt: NOW + 600 }), true);
});

test('addresses in one IPv6 network count together', () => {
  const isAllowed = limiter(1, 600);
  const from = (sourceInfo) => isAllowed(request(3660, { request: { sourceInfo, sourceType: 'IP6' } }));
  assert.deepEqual([from('2001:db8:1:2:a::1'), from('2001:db8:1:2:b::2'), from('2001:db8:1:3::1')], [true, false, true]);
});

const script = fileURLToPath(new URL('./write-policy.mjs', import.meta.url));

test('answers one line per request, with the event id, when started through a link', async () => {
  const link = join(mkdtempSync(join(tmpdir(), 'openfumes-')), 'policy.mjs');
  symlinkSync(script, link);
  const child = spawn(process.execPath, ['--jitless', link], { env: { SCORER_PUBKEY: SCORER } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(`${JSON.stringify(request(3660))}\n`);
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

test('with a list of approved keys, only they may send what drivers send', () => {
  const approved = new Set(['b'.repeat(64)]);
  const by = (kind, pubkey, tags = undefined) => decide(request(kind, { event: { pubkey, ...(tags && { tags }) } }), SCORER, new Set(), approved);
  for (const kind of [3660, 3664, 3665, 3666, 3667]) {
    assert.equal(by(kind, 'a'.repeat(64)).action, 'reject', String(kind));
    assert.match(by(kind, 'a'.repeat(64)).msg, /^restricted: .*Ask for access in the app/);
    assert.equal(by(kind, 'b'.repeat(64)).action, 'accept', String(kind));
  }
  // An anonymous report, from a key used once, with a pass for the scorer to check
  assert.equal(by(3660, 'a'.repeat(64), [['pass', 'k', 'salt', 'sig']]).action, 'accept');
  // A pass is for price reports. On anything else it lets nobody in.
  for (const kind of [3662, 3664, 3665, 3666, 3667, 33669]) {
    assert.equal(by(kind, 'a'.repeat(64), [['pass', 'k', 'salt', 'sig'], ['p', SCORER]]).action, 'reject', String(kind));
  }
  // Profiles, deletions and zap receipts stay open, and so does whatever a backup brings in
  for (const kind of [0, 5, 9735]) assert.equal(by(kind, 'a'.repeat(64)).action, 'accept', String(kind));
  assert.equal(decide(request(3660, { request: { sourceType: 'Import' } }), SCORER, new Set(), approved).action, 'accept');
});

test('the list of approved keys is read again when it changes, and none set means anyone', async () => {
  assert.equal(approvedKeys(undefined)(), null);
  const path = join(mkdtempSync(join(tmpdir(), 'approved-')), 'approved.txt');
  const approved = approvedKeys(path);
  assert.equal(approved().size, 0);
  writeFileSync(path, `${'b'.repeat(64)}\n`);
  assert.deepEqual([...approved()], ['b'.repeat(64)]);
  await new Promise((done) => setTimeout(done, 20));
  writeFileSync(path, `${'b'.repeat(64)}\n${'c'.repeat(64)}\n`);
  assert.equal(approved().size, 2);
});

test('a key that is not approved sends only small events, and few of them from one address', () => {
  const approved = new Set(['b'.repeat(64)]);
  const limits = () => [limiter(), limiter(OTHERS_MAX_EVENTS)];
  const by = (pubkey, kind, more = {}, [all, others] = limits()) => decideWithLimits(request(kind, { event: { pubkey, ...more } }), SCORER, new Set(), approved, all, others);
  // A profile, a zap receipt and a price report with a pass still get in.
  for (const kind of [0, 9735]) assert.equal(by('a'.repeat(64), kind).action, 'accept', String(kind));
  assert.equal(by('a'.repeat(64), 3660, { tags: [['pass', 'k', 'salt', 'sig']] }).action, 'accept');
  // Not one that is large
  const large = { content: 'x'.repeat(OTHERS_MAX_BYTES) };
  assert.match(by('a'.repeat(64), 0, large).msg, /^invalid: too large/);
  assert.equal(by('b'.repeat(64), 0, large).action, 'accept');
  assert.equal(by(SCORER, 33660, large).action, 'accept');
  // and not many
  const shared = limits();
  for (let i = 0; i < OTHERS_MAX_EVENTS; i++) assert.equal(by('a'.repeat(64), 9735, {}, shared).action, 'accept');
  assert.match(by('c'.repeat(64), 9735, {}, shared).msg, /^rate-limited: /);
  // Someone approved at the same address is not held up by them.
  assert.equal(by('b'.repeat(64), 3660, {}, shared).action, 'accept');
  // Without a list of approved keys, everyone sends as before.
  assert.equal(decideWithLimits(request(0, { event: large }), SCORER, new Set(), null, ...limits()).action, 'accept');
});
