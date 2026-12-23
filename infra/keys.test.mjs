import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEYS_PER_INVITE, makeKeys } from './beta/keys.mjs';

const key = (c) => c.repeat(64);

function setup(reports = []) {
  const dir = mkdtempSync(join(tmpdir(), 'keys-'));
  const files = { approvedFile: join(dir, 'approved.txt'), logFile: join(dir, 'keys.jsonl'), requestsFile: join(dir, 'access.jsonl'), invitesFile: join(dir, 'invites.json') };
  const fetch = async (url) => {
    assert.equal(url, 'http://scorer/v1/export/reports.ndjson?countries=all');
    return { ok: true, text: async () => reports.map((event, seq) => `${JSON.stringify({ seq, event })}\n`).join('') };
  };
  const keys = makeKeys({ ...files, appUrl: 'https://app.example/', scorerUrl: 'http://scorer', fetch });
  const ask = (pubkey, more = {}) => appendFileSync(files.requestsFile, `${JSON.stringify({ at: '2026-12-18T15:00:00.000Z', pubkey, contact: '', area: '', ...more })}\n`);
  const approved = () => (existsSync(files.approvedFile) ? readFileSync(files.approvedFile, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { keys, files, ask, approved };
}

test('the first time, every key that sent a report is let in, but not one used once for an anonymous report', async () => {
  const s = setup([{ pubkey: key('a'), tags: [] }, { pubkey: key('a'), tags: [] }, { pubkey: key('b'), tags: [['pass', 'k', 's', 'x']] }, { pubkey: key('c'), tags: [] }]);
  assert.equal(await s.keys.seed(), true);
  assert.deepEqual(s.approved(), [key('a'), key('c')]);
  assert.equal(statSync(s.files.approvedFile).mode & 0o777, 0o644);
  assert.deepEqual(s.keys.overview().approved.map((k) => [k.pubkey, k.via]), [[key('a'), 'reported'], [key('c'), 'reported']]);
  // Only the first time
  s.keys.remove(key('c'));
  assert.equal(await s.keys.seed(), true);
  assert.deepEqual(s.approved(), [key('a')]);
});

test('with no reports yet, the first time still counts, and nobody is let in', async () => {
  const s = setup();
  await s.keys.seed();
  assert.deepEqual(s.approved(), []);
  assert.ok(existsSync(s.files.logFile));
});

test('a key that asks waits, and is approved or declined here', async () => {
  const s = setup();
  await s.keys.seed();
  s.ask(key('d'), { contact: 'npub or email', area: 'Owenton' });
  s.ask(key('e'));
  const { waiting } = s.keys.overview();
  assert.deepEqual(waiting.map((k) => [k.pubkey, k.contact, k.area]), [[key('d'), 'npub or email', 'Owenton'], [key('e'), '', '']]);
  assert.match(waiting[0].npub, /^npub1/);
  s.keys.approve(key('d'));
  s.keys.decline(key('e'));
  assert.deepEqual(s.approved(), [key('d')]);
  const after = s.keys.overview();
  assert.deepEqual([after.waiting, after.approved.map((k) => k.pubkey), after.declined.map((k) => k.pubkey)], [[], [key('d')], [key('e')]]);
  assert.throws(() => s.keys.approve('not a key'));
});

test('an invitation lets in the keys that bring it, while its person is approved, a few at most', async () => {
  const s = setup();
  await s.keys.seed();
  const link = s.keys.linkFor('Ana@example.com');
  assert.match(link, /^https:\/\/app\.example\/#invite=[A-Za-z0-9_-]{22}$/);
  assert.equal(s.keys.linkFor('ana@example.com'), link);
  assert.equal(statSync(s.files.invitesFile).mode & 0o777, 0o600);
  const code = link.split('=')[1];
  s.ask(key('1'), { invite: code });
  s.keys.sync(['someone@example.com']);
  assert.deepEqual(s.approved(), [], 'not while Ana is not approved');
  s.keys.sync(['ana@example.com']);
  assert.deepEqual(s.approved(), [key('1')]);
  assert.deepEqual(s.keys.overview().approved.map((k) => [k.via, k.email]), [['invite', 'ana@example.com']]);
  for (const c of ['2', '3', '4']) s.ask(key(c), { invite: code });
  s.ask(key('5'), { invite: 'not-the-code-at-all' });
  s.keys.sync(['ana@example.com']);
  assert.equal(s.approved().length, KEYS_PER_INVITE);
  assert.ok(!s.approved().includes(key('5')));
  assert.deepEqual(s.keys.overview().waiting.map((k) => k.pubkey), [key('4'), key('5')]);
  // Removing Ana takes her keys out, and her invitation no longer lets them back in
  s.keys.removeEmail('ANA@example.com');
  s.keys.sync(['ana@example.com']);
  assert.deepEqual(s.approved(), []);
});

test('keys are shown as npubs', async () => {
  const { npub } = await import('./beta/keys.mjs');
  assert.equal(npub('2fcd318ab920a9ce0fab1ee0fab1df2add666fdcc671281c6d3d755c0e83d41e'), 'npub19lxnrz4eyz5uuratrms04vwl9twkvm7ucecjs8rd8464cr5r6s0q6z3y20');
});
