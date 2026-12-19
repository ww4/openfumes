import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./splash/server/requests.mjs', import.meta.url));

async function start(file, photos) {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address();
  free.close();
  await once(free, 'close');
  const child = spawn(process.execPath, [script], { env: { REQUESTS_FILE: file, FEEDBACK_FILE: `${file}.feedback`, PORT: String(port), ...(photos && { PHOTOS_DIR: photos }) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  const ask = (body) => fetch(`http://127.0.0.1:${port}/request`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }).then((r) => r.status);
  const write = (body) => fetch(`http://127.0.0.1:${port}/feedback`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.status);
  const send = (body, about, type = 'image/jpeg') => fetch(`http://127.0.0.1:${port}/scan-photo`, { method: 'POST', body, headers: { 'content-type': type, 'x-scan': about } }).then((r) => r.status);
  return { ask, write, send, stop: async () => { child.kill(); await once(child, 'exit'); } };
}
const lines = async (file) => (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));

test('keeps each request for beta access once, also after a restart', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'openfumes-splash-')), 'requests.jsonl');
  const first = await start(file);
  assert.equal(await first.ask({ email: 'a@example.com', area: 'Springfield\n62701' }), 204);
  assert.equal(await first.ask({ email: 'A@example.com' }), 204);
  await first.stop();
  const second = await start(file);
  assert.equal(await second.ask({ email: 'a@example.com' }), 204);
  assert.equal(await second.ask({ email: 'b@example.com' }), 204);
  await second.stop();
  const found = await lines(file);
  assert.deepEqual(found.map(({ email, area }) => [email, area]), [['a@example.com', 'Springfield 62701'], ['b@example.com', '']]);
  assert.deepEqual(Object.keys(found[0]), ['at', 'email', 'area']);
  assert.equal((await stat(file)).mode & 0o137, 0); // nobody outside its group
});

test('turns away what is not a request, and ignores bots without telling them', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'openfumes-splash-')), 'requests.jsonl');
  const { ask, stop } = await start(file);
  for (const bad of ['{', 'null', '[]', { email: 'x' }, { email: 'a b@example.com' }, { email: 5 }]) assert.equal(await ask(bad), 400, JSON.stringify(bad));
  assert.equal(await ask({ email: 'bot@example.com', website: 'spam' }), 204);
  await stop();
  await assert.rejects(readFile(file));
});

test('keeps feedback with its line breaks, and without what could disturb a terminal or a page', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'openfumes-splash-')), 'requests.jsonl');
  const { write, stop } = await start(file);
  assert.equal(await write({ message: ' One\r\ntwo\u001b[31m\u202e 👨‍👩‍👧 ', contact: 'me\n@example.com', device: 'Phone', extra: 'x' }), 204);
  assert.equal(await write({ message: 'x'.repeat(9000) }), 204);
  for (const bad of [{}, { message: '  ' }, { message: 5 }]) assert.equal(await write(bad), 400);
  assert.equal(await write({ message: 'x'.repeat(20000) }).catch(() => 413), 413);
  await stop();
  const [first, long, ...rest] = await lines(`${file}.feedback`);
  assert.deepEqual([first.message, first.contact, first.device], ['One\ntwo [31m  👨‍👩‍👧', 'me @example.com', 'Phone']);
  assert.deepEqual(Object.keys(first), ['id', 'at', 'message', 'contact', 'device']);
  assert.equal(long.message.length, 5000);
  assert.equal(rest.length, 0);
});

test('keeps a photo the app read wrong, with what it read and what the driver typed, and forgets it after 90 days', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openfumes-splash-'));
  const photos = join(dir, 'photos');
  const first = await start(join(dir, 'requests.jsonl'), photos);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const about = JSON.stringify({ kind: 'pump', why: 'changed', read: [{ fuel: 'diesel', mills: 9799 }, { fuel: '<b>', mills: 1 }], typed: [{ fuel: 'diesel', mills: 4799 }], device: 'Phone', station: 'osm:node/1' });
  assert.equal(await first.send(jpeg, about), 204);
  assert.equal(await first.send(Buffer.from('<svg/>'), about), 400);
  assert.equal(await first.send(jpeg, about, 'image/png'), 415);
  assert.equal(await first.send(jpeg, '{'), 204);
  assert.equal(await first.send(jpeg, JSON.stringify({ kind: 'unreadable', why: 'unreadable', error: 'RangeError: Array buffer allocation failed\u001b' })), 204);
  assert.equal(await first.send(Buffer.alloc(9 * 1024 * 1024, 0xff)).catch(() => 413), 413);
  await first.stop();
  const [line, bare, failed] = await lines(join(photos, 'photos.jsonl'));
  assert.equal(failed.error, 'RangeError: Array buffer allocation failed');
  assert.deepEqual(line, { id: line.id, at: line.at, kind: 'pump', why: 'changed', read: [{ fuel: 'diesel', mills: 9799 }], typed: [{ fuel: 'diesel', mills: 4799 }], device: 'Phone' });
  assert.equal(bare.kind, 'unknown');
  assert.deepEqual(await readFile(join(photos, `${line.id}.jpg`)), jpeg);
  assert.equal((await stat(join(photos, `${line.id}.jpg`))).mode & 0o137, 0);

  // A photo from 91 days ago, and its line
  const old = new Date(Date.now() - 91 * 24 * 3600 * 1000);
  await utimes(join(photos, `${line.id}.jpg`), old, old);
  const list = (await readFile(join(photos, 'photos.jsonl'), 'utf8')).replace(line.at, old.toISOString());
  await writeFile(join(photos, 'photos.jsonl'), list);
  const second = await start(join(dir, 'requests.jsonl'), photos);
  await second.stop();
  assert.deepEqual((await lines(join(photos, 'photos.jsonl'))).map((l) => l.id), [bare.id, failed.id]);
  assert.deepEqual((await readdir(photos)).sort(), [`${bare.id}.jpg`, `${failed.id}.jpg`, 'photos.jsonl'].sort());
});

test('takes no photos where it is not given a place for them', async () => {
  const { send, stop } = await start(join(await mkdtemp(join(tmpdir(), 'openfumes-splash-')), 'requests.jsonl'));
  assert.equal(await send(Buffer.from([0xff, 0xd8, 0xff]), '{}'), 404);
  await stop();
});
