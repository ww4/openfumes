import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { makeLoginCheck } from './beta/access.mjs';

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
