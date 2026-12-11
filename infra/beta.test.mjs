import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeLoginCheck } from './beta/access.mjs';
import { DEFAULT_MESSAGE, fillIn, mailLink, problemIn } from './beta/message.mjs';
import { makeNotifier, readCopy } from './beta/notify.mjs';

const NOW = 1796850000;
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (claims = {}, head = {}, key = privateKey) => {
  const text = `${part({ alg: 'RS256', kid: 'k1', ...head })}.${part({ iss: 'https://team.cloudflareaccess.com', aud: ['app'], email: 'owner@example.com', exp: NOW + 60, ...claims })}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(key, 'base64url')}`;
};
function check() {
  const asked = [];
  const fetchJson = async (url) => { asked.push(url); return { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }; };
  return { asked, whoIs: makeLoginCheck({ team: 'team', audience: 'app', fetchJson, now: () => NOW * 1000 }) };
}

test('knows who logged in through Access, and asks for its keys once', async () => {
  const { asked, whoIs } = check();
  assert.equal(await whoIs(token()), 'owner@example.com');
  assert.equal(await whoIs(token()), 'owner@example.com');
  assert.deepEqual(asked, ['https://team.cloudflareaccess.com/cdn-cgi/access/certs']);
});

test('lets nobody else in', async () => {
  const { asked, whoIs } = check();
  const [head, , signature] = token().split('.');
  const refused = {
    'no token': '', 'not a token': 'a.b.c',
    'another application': token({ aud: ['other'] }), 'another team': token({ iss: 'https://other.cloudflareaccess.com' }),
    expired: token({ exp: NOW }), 'never expires': token({ exp: undefined }), 'not yet valid': token({ nbf: NOW + 3600 }),
    'no email': token({ email: undefined }), 'signed by someone else': token({}, {}, other),
    'changed after signing': `${head}.${part({ iss: 'https://team.cloudflareaccess.com', aud: ['app'], email: 'x@example.com', exp: NOW + 60 })}.${signature}`,
    unsigned: token({}, { alg: 'none' }), 'another algorithm': token({}, { alg: 'HS256' }), 'an unknown key': token({}, { kid: 'k2' }),
  };
  for (const [why, value] of Object.entries(refused)) assert.equal(await whoIs(value), null, why);
  assert.equal(asked.length, 1);
});

function notifier(over = {}) {
  const file = join(mkdtempSync(join(tmpdir(), 'openfumes-beta-')), 'notified.json');
  const state = { mails: [], answer: { success: true }, requests: [], feedback: [] };
  const make = () => makeNotifier({
    account: 'a', token: 't', from: 'notify@example.org', to: 'owner@example.org', file, page: 'https://admin.example.org',
    lists: { requests: () => state.requests, feedback: () => state.feedback },
    fetch: async (url, { body }) => { state.mails.push(JSON.parse(body)); return { json: async () => state.answer }; }, ...over,
  });
  return { state, make };
}

test('emails what is new once, also after a restart', async () => {
  const { state, make } = notifier();
  const first = make();
  await first.check();
  assert.equal(state.mails.length, 0);
  state.requests.push({ email: 'a@example.com', area: 'Springfield' });
  state.feedback.push({ message: 'Slow map', contact: 'npub1x', device: 'Phone' }, { message: 'Nice', contact: '', device: '' });
  await first.check();
  await make().check();
  assert.equal(state.mails.length, 1);
  const [{ to, from, subject, text }] = state.mails;
  assert.deepEqual([to, from.address, subject], ['owner@example.org', 'notify@example.org', 'OpenFumes: 2 new feedback messages, 1 new beta request']);
  for (const part of ['Slow map', 'npub1x', 'Nice', 'a@example.com, Springfield', 'https://admin.example.org']) assert.ok(text.includes(part), part);
});

test('an email that fails is tried again, and the page can say why', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { state, make } = notifier();
  const it = make();
  state.requests.push({ email: 'a@example.com', area: '' });
  state.answer = { success: false, errors: [{ message: 'not verified' }] };
  await it.check();
  assert.equal(it.problem(), 'Cloudflare: not verified');
  state.answer = { success: true };
  await it.check();
  assert.equal(it.problem(), null);
  assert.equal(state.mails.length, 2);
});

test('without an address it sends nothing and says so', async () => {
  const { state, make } = notifier({ to: undefined });
  state.requests.push({ email: 'a@example.com', area: '' });
  const it = make();
  await it.check();
  assert.equal(state.mails.length, 0);
  assert.match(it.problem(), /No address/);
});

test('a backup copy that did not go out is emailed once a day', async () => {
  let now = Date.parse('2026-12-11T12:00:00Z');
  const file = join(mkdtempSync(join(tmpdir(), 'openfumes-copy-')), 'last.json');
  const { state, make } = notifier({ copy: () => readCopy(file, now), now: () => now });
  const it = make();
  await it.checkCopy(); // never set up
  writeFileSync(file, '{"at":"2026-12-11T08:10:00Z"}');
  await it.checkCopy();
  now += 24 * 3_600_000; // the next one is a few hours late
  await it.checkCopy();
  assert.equal(state.mails.length, 0);
  now += 6 * 3_600_000;
  await it.checkCopy();
  await it.checkCopy();
  assert.equal(state.mails.length, 1);
  assert.match(state.mails[0].text, /2026-12-11T08:10:00Z/);
  now += 24 * 3_600_000;
  await it.checkCopy();
  assert.equal(state.mails.length, 2);
  writeFileSync(file, 'damaged');
  assert.deepEqual(readCopy(file, now), { at: null, old: true });
  assert.equal(readCopy(undefined), null);
});

const APP = 'https://app.example.org';
const ana = { email: 'ana+test@example.com', area: 'Springfield', at: '2026-12-10T20:00:00.000Z' };

test('fills in the variables of the message, with other words where something is not known', () => {
  assert.equal(fillIn('{email} in {area|your area}, asked {asked}: {app} {area}', ana, APP), 'ana+test@example.com in Springfield, asked December 10: https://app.example.org Springfield');
  assert.equal(fillIn('{ area | your area }|{area}|{asked|lately}', { email: 'b@example.com', area: '', at: null }, APP), ' your area ||lately');
  assert.equal(fillIn('{nobody} {} {constructor}', ana, APP), '{nobody} {} {constructor}');
  // What people typed is not searched for variables again.
  assert.equal(fillIn('{area}', { ...ana, area: '{app}' }, APP), '{app}');
});

test('the link keeps line breaks, and nothing in it can add a recipient', () => {
  const link = new URL(mailLink({ subject: 'Hi {area}', body: 'One\n\nTwo & three' }, { ...ana, area: 'X&bcc=evil@example.com' }, APP));
  assert.equal(decodeURIComponent(link.pathname), 'ana+test@example.com');
  assert.deepEqual([...link.searchParams.keys()], ['subject', 'body']);
  assert.equal(link.searchParams.get('subject'), 'Hi X&bcc=evil@example.com');
  assert.equal(link.searchParams.get('body'), 'One\r\n\r\nTwo & three');
});

test('says what is wrong with a message before it is saved', () => {
  assert.equal(problemIn(DEFAULT_MESSAGE), null);
  assert.equal(problemIn({ subject: 'Hi', body: '{area|your area}' }), null);
  assert.match(problemIn({ subject: 'Hi {name}', body: 'x' }), /no variable \{name\}/);
  for (const bad of [{}, undefined, { subject: 'Hi' }, { subject: ' ', body: 'x' }, { subject: 'a\nb', body: 'x' }, { subject: 'Hi', body: ' ' }, { subject: 'Hi', body: 'x'.repeat(3001) }]) assert.ok(problemIn(bad), JSON.stringify(bad));
});
