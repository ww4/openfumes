import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { Access, askedHash } from './access.js';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, recorder, reference, station } from './testing.js';

const [A, B] = [keys.a, keys.b].map(getPublicKey) as [string, string];

function start(approved: string[] | null) {
  const dir = mkdtempSync(join(tmpdir(), 'access-'));
  const approvedPath = join(dir, 'approved.txt');
  const requestsPath = join(dir, 'access.jsonl');
  if (approved) writeFileSync(approvedPath, approved.map((k) => `${k}\n`).join(''));
  const db = openDb(':memory:');
  const ctx = context([station('osm:node/1')]);
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW });
  const access = new Access({ approvedPath: approved ? approvedPath : null, requestsPath, now: () => NOW });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW, access });
  return { api, scorer, approvedPath, requestsPath };
}

const ask = (key: Uint8Array, body = { contact: 'me@example.com', area: 'Owenton', invite: null as string | null }, over: { u?: string; at?: number } = {}) => ({
  auth: finalizeEvent({ kind: 27235, created_at: over.at ?? NOW, content: '', tags: [['u', over.u ?? 'https://app.example/v1/access'], ['method', 'POST'], ['payload', askedHash(body)]] }, key),
  ...body,
});

test('without a list, everyone may send and there is nothing to ask for', async () => {
  const { api } = start(null);
  expect((await api.inject(`/v1/access/${A}`)).json()).toEqual({ open: true, approved: true, asked: false });
});

test('a key asks with its signature, and the request waits for the admin page', async () => {
  const { api, requestsPath } = start([B]);
  expect((await api.inject(`/v1/access/${A}`)).json()).toEqual({ open: false, approved: false, asked: false });
  expect((await api.inject(`/v1/access/${B}`)).json()).toEqual({ open: false, approved: true, asked: false });
  const good = ask(keys.a, { contact: ' me@example.com\u0007', area: 'Owenton', invite: 'abcdefghijklmnop1234' });
  expect((await api.inject({ method: 'POST', url: '/v1/access', payload: good })).json()).toEqual({ open: false, approved: false, asked: true });
  const kept = readFileSync(requestsPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  expect(kept).toEqual([{ at: new Date(NOW * 1000).toISOString(), pubkey: A, contact: 'me@example.com', area: 'Owenton', invite: 'abcdefghijklmnop1234' }]);
  expect((await api.inject(`/v1/access/${A}`)).json()).toMatchObject({ asked: true });
});

test('a request that is not signed for this, or too old, is refused', async () => {
  const { api } = start([]);
  const body = { contact: '', area: '', invite: null };
  const forged = ask(keys.a, body);
  for (const payload of [
    ask(keys.a, body, { u: 'https://app.example/v1/passes' }),
    ask(keys.a, body, { at: NOW - 3600 }),
    { ...forged, contact: 'someone else' },
    { ...forged, auth: { ...forged.auth, pubkey: B } },
  ]) expect((await api.inject({ method: 'POST', url: '/v1/access', payload })).statusCode).toBe(400);
});

test('passes for anonymous reports go only to approved keys', async () => {
  const { scorer } = start([B]);
  const access = new Access({ approvedPath: null, requestsPath: null, now: () => NOW });
  const passes = scorer.passes;
  const keyId = passes.keys()[0]!.id;
  const blinded = [Buffer.alloc(256, 1).toString('base64url')];
  const payload = createHash('sha256').update(JSON.stringify([keyId, blinded])).digest('hex');
  const auth = finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [['u', 'https://x.example/v1/passes'], ['method', 'POST'], ['payload', payload]] }, keys.a);
  expect(() => passes.issue(auth, keyId, blinded, () => [A], () => false)).toThrow(/beta testers/);
  // Approved, it gets as far as the rule about days of reports
  expect(() => passes.issue(auth, keyId, blinded, () => [A], (k) => k.some((x) => access.isApproved(x)))).toThrow(/different days/);
});

test('where messages about pledges go is set with a signature, kept, and never told back', async () => {
  const { MessageTo, messageToHash } = await import('./messageTo.js');
  const dir = mkdtempSync(join(tmpdir(), 'message-to-'));
  const path = join(dir, 'message-to.jsonl');
  const db = openDb(':memory:');
  const ctx = context([station('osm:node/1')]);
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW, messageTo: new MessageTo({ path, now: () => NOW }) });
  const signed = (key: Uint8Array, to: string | null, u = 'https://app.example/v1/message-to') => ({
    auth: finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [['u', u], ['method', 'POST'], ['payload', messageToHash(to)]] }, key), to,
  });
  expect((await api.inject({ method: 'POST', url: '/v1/message-to', payload: signed(keys.a, B) })).statusCode).toBe(204);
  expect((await api.inject({ method: 'POST', url: '/v1/message-to', payload: { ...signed(keys.a, B), to: A } })).statusCode).toBe(400);
  expect((await api.inject({ method: 'POST', url: '/v1/message-to', payload: signed(keys.a, B, 'https://app.example/v1/access') })).statusCode).toBe(400);
  expect((await api.inject({ method: 'POST', url: '/v1/message-to', payload: signed(keys.a, null) })).statusCode).toBe(204);
  expect(readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l))).toEqual([{ at: NOW, pubkey: A, to: B }, { at: NOW, pubkey: A, to: null }]);
  for (const url of [`/v1/message-to`, `/v1/message-to/${A}`, `/v1/message-to?pubkey=${A}`]) expect((await api.inject(url)).statusCode).toBe(404);
});

test('one key asking over and over is kept a few times, and then changes nothing', async () => {
  const { api, requestsPath } = start([]);
  for (let i = 0; i < 12; i++) {
    const res = await api.inject({ method: 'POST', url: '/v1/access', payload: ask(keys.a, { contact: `try ${i}`, area: '', invite: null }) });
    expect(res.json()).toEqual({ open: false, approved: false, asked: true });
  }
  expect(readFileSync(requestsPath, 'utf8').trim().split('\n')).toHaveLength(5);
  // Another key is still heard, and so is this one when it brings the invitation it then got.
  await api.inject({ method: 'POST', url: '/v1/access', payload: ask(keys.b) });
  await api.inject({ method: 'POST', url: '/v1/access', payload: ask(keys.a, { contact: '', area: '', invite: 'abcdefghijklmnop' }) });
  const kept = readFileSync(requestsPath, 'utf8').trim().split('\n');
  expect(kept).toHaveLength(7);
  expect(JSON.parse(kept[6]!)).toMatchObject({ pubkey: A, invite: 'abcdefghijklmnop' });
});

test('saying again where messages go is not kept, and neither is changing it without end', async () => {
  const { MessageTo, MessageToRefused, messageToHash } = await import('./messageTo.js');
  const path = join(mkdtempSync(join(tmpdir(), 'message-to-')), 'message-to.jsonl');
  const signed = (to: string | null) => finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [['u', 'https://app.example/v1/message-to'], ['method', 'POST'], ['payload', messageToHash(to)]] }, keys.a);
  const lines = () => readFileSync(path, 'utf8').trim().split('\n').length;
  const first = new MessageTo({ path, now: () => NOW });
  first.set(signed(B), B);
  for (let i = 0; i < 5; i++) first.set(signed(B), B);
  expect(lines()).toBe(1);
  // What is in the file counts after a restart too.
  const second = new MessageTo({ path, now: () => NOW });
  second.set(signed(B), B);
  expect(lines()).toBe(1);
  for (let i = 0; i < 19; i++) second.set(signed(i % 2 ? B : null), i % 2 ? B : null);
  expect(lines()).toBe(20);
  expect(() => second.set(signed(A), A)).toThrow(MessageToRefused);
  expect(lines()).toBe(20);
});
