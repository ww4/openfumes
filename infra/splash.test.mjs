import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./splash/server/requests.mjs', import.meta.url));

async function start(file) {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address();
  free.close();
  await once(free, 'close');
  const child = spawn(process.execPath, [script], { env: { REQUESTS_FILE: file, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  const ask = (body) => fetch(`http://127.0.0.1:${port}/request`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }).then((r) => r.status);
  return { ask, stop: async () => { child.kill(); await once(child, 'exit'); } };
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
