import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeLoginCheck } from './beta/access.mjs';
import { makeCloudflareMail, makePostmark, page } from './beta/mail.mjs';
import { compose, composeReply, DEFAULT_MESSAGE, fillIn, mailLink, problemIn, reachBy, replyLink, toHtml, toText } from './beta/message.mjs';
import { makeNotifier, readCopy } from './beta/notify.mjs';
import { reviewDue, waitingPhotos, zip } from './beta/review.mjs';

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
    mailer: makeCloudflareMail({ account: 'a', token: 't', fetch: async (url, { body }) => { state.mails.push(JSON.parse(body)); return { json: async () => state.answer }; } }),
    from: 'notify@example.org', to: 'owner@example.org', file, page: 'https://admin.example.org',
    lists: { requests: () => state.requests, feedback: () => state.feedback }, ...over,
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

test('the message becomes HTML in which nothing typed can be markup', () => {
  assert.equal(toHtml('Hi **you**, see [the app](https://app.example.org) or https://example.org/a_b.\nNext *line*'),
    '<p>Hi <strong>you</strong>, see <a href="https://app.example.org">the app</a> or <a href="https://example.org/a_b">https://example.org/a_b</a>.<br>\nNext <em>line</em></p>');
  assert.equal(toHtml('- one\n- two\n\n1. a\n2. b\n\n# Hello'), '<ul><li>one</li><li>two</li></ul>\n<ol><li>a</li><li>b</li></ol>\n<h2>Hello</h2>');
  assert.equal(toHtml('<img src=x onerror=alert(1)> & "q"'), '<p>&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;</p>');
  assert.equal(toHtml('[x](javascript:alert(1)) [y](https://a.example/"onclick=")'), '<p>[x](javascript:alert(1)) <a href="https://a.example/&quot;onclick=&quot;">y</a></p>');
  // An underscore inside an address is not a slant.
  assert.equal(toHtml('john_doe_x@example.com'), '<p>john_doe_x@example.com</p>');
});

test('the plain text has no marks, and its links are written out', () => {
  assert.equal(toText('# Hi\n\nTry **it**: [the app](https://app.example.org), *now*\n\n\n- one'), 'Hi\n\nTry it: the app (https://app.example.org), now\n\n- one');
  const { subject, html, text } = compose({ subject: 'For {area}', body: 'Sign in with **{email}**' }, ana, APP);
  assert.deepEqual([subject, html, text], ['For Springfield', '<p>Sign in with <strong>ana+test@example.com</strong></p>', 'Sign in with ana+test@example.com']);
  assert.equal(new URL(mailLink({ subject: 'S', body: '**Hi** [app](https://a.example)' }, ana, APP)).searchParams.get('body'), 'Hi app (https://a.example)');
});

test('Postmark gets HTML and text, with no tracking, and its errors are put in words', async () => {
  const asked = [];
  let answer = { ErrorCode: 0, MessageID: 'm1' };
  const postmark = makePostmark({ token: 'tok', fetch: async (url, { headers, body }) => { asked.push({ url, headers, body: JSON.parse(body) }); return { json: async () => answer }; } });
  const from = { address: 'hello@example.org', name: 'OpenFumes' };
  assert.equal(await postmark.send({ from, replyTo: from, to: 'a@example.com', subject: 'S', text: 'T', html: '<p>T</p>' }), 'm1');
  assert.equal(asked[0].url, 'https://api.postmarkapp.com/email');
  assert.equal(asked[0].headers['x-postmark-server-token'], 'tok');
  assert.deepEqual(asked[0].body, { From: 'OpenFumes <hello@example.org>', To: 'a@example.com', ReplyTo: 'OpenFumes <hello@example.org>', Subject: 'S', TextBody: 'T', HtmlBody: '<p>T</p>', MessageStream: 'outbound', TrackOpens: false, TrackLinks: 'None' });
  answer = { ErrorCode: 412, Message: 'pending' };
  await assert.rejects(postmark.send({ from, to: 'a@example.com', subject: 'S', text: 'T' }), /not approved the account yet/);
  answer = { ErrorCode: 999, Message: 'Odd' };
  await assert.rejects(postmark.send({ from, to: 'a@example.com', subject: 'S', text: 'T' }), /Postmark: Odd/);
  assert.match(page('A <b>', '<p><a href="https://x.example">x</a></p>'), /<title>A &lt;b&gt;<\/title>[\s\S]*<a style="color:#0a4a94" href="https:\/\/x.example">/);
});

test('feedback is answered by email or on Nostr, and only at an address they wrote down', () => {
  assert.deepEqual(reachBy(' ana@example.com '), { email: 'ana@example.com' });
  assert.deepEqual(reachBy('mailto:ana@example.com'), { email: 'ana@example.com' });
  const npub = 'npub19lxnrz4eyz5uuratrms04vwl9twkvm7ucecjs8rd8464cr5r6s0q6z3y20';
  assert.deepEqual(reachBy(`nostr:${npub}`), { npub });
  for (const contact of ['', undefined, '@ana', 'ana@example.com, eve@example.com', 'ana@example.com\nBcc: eve@example.com']) assert.equal(reachBy(contact), null, contact);
});

test('a reply quotes what they wrote, and nothing either side typed can be markup', () => {
  const feedback = { at: '2026-12-16T10:00:00.000Z', message: 'The map is <b>slow</b>\nsometimes' };
  const { subject, html, text } = composeReply(feedback, 'Thanks, **fixed** <i>now</i>');
  assert.equal(subject, 'Re: your OpenFumes feedback');
  assert.match(html, /^<p>Thanks, <strong>fixed<\/strong> &lt;i&gt;now&lt;\/i&gt;<\/p>/);
  assert.match(html, /<blockquote[^>]*>The map is &lt;b&gt;slow&lt;\/b&gt;<br>\nsometimes<\/blockquote>$/);
  assert.equal(text, 'Thanks, fixed <i>now</i>\n\nOn 2026-12-16 you wrote:\n> The map is <b>slow</b>\n> sometimes');
  const link = new URL(replyLink('ana@example.com', feedback, 'Thanks'));
  assert.equal(link.pathname, 'ana%40example.com');
  assert.equal(link.searchParams.get('body'), 'Thanks\r\n\r\nOn 2026-12-16 you wrote:\r\n> The map is <b>slow</b>\r\n> sometimes');
});

test('photos are ready for review at 10, or at 3 once the oldest has waited 60 days', () => {
  const day = 24 * 3_600_000;
  const now = Date.parse('2026-12-20T00:00:00Z');
  const photos = (n, oldest) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, at: new Date(now - (i === 0 ? oldest : 1) * day).toISOString() }));
  assert.equal(reviewDue(photos(9, 10), now), false);
  assert.equal(reviewDue(photos(10, 1), now), true);
  assert.equal(reviewDue(photos(3, 61), now), true);
  assert.equal(reviewDue(photos(2, 89), now), false);
  const waiting = waitingPhotos(photos(4, 5), [{ ids: ['p1', 'p2'] }, { ids: 'bad' }]);
  assert.deepEqual(waiting.map((p) => p.id), ['p0', 'p3']);
});

test('the photos for review come as a zip file, each file whole and named', () => {
  const files = [{ name: 'photos.jsonl', data: Buffer.from('{"id":"a"}\n') }, { name: 'a.jpg', data: Buffer.alloc(700, 0xff) }];
  const archive = zip(files, new Date('2026-12-17T03:04:06Z'));
  // Read it back the way an unzip program does: from the directory at the end.
  const end = archive.length - 22;
  assert.equal(archive.readUInt32LE(end), 0x06054b50);
  assert.equal(archive.readUInt16LE(end + 10), 2);
  let at = archive.readUInt32LE(end + 16);
  for (const { name, data } of files) {
    assert.equal(archive.readUInt32LE(at), 0x02014b50);
    const [crc, size, nameLength, offset] = [archive.readUInt32LE(at + 16), archive.readUInt32LE(at + 24), archive.readUInt16LE(at + 28), archive.readUInt32LE(at + 42)];
    assert.equal(archive.toString('utf8', at + 46, at + 46 + nameLength), name);
    assert.equal(archive.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + archive.readUInt16LE(offset + 26);
    assert.deepEqual(archive.subarray(start, start + size), data);
    assert.equal(crc, crc32(data));
    assert.equal(archive.readUInt16LE(offset + 12), (46 << 9) | (12 << 5) | 17); // 2026-12-17
    at += 46 + nameLength;
  }
});

test('emails once when photos are ready for review, and again only for the next batch', async () => {
  let ready = { count: 4, due: false };
  const { state, make } = notifier({ review: () => ready });
  const it = make();
  await it.checkReview();
  assert.equal(state.mails.length, 0);
  ready = { count: 10, due: true };
  await it.checkReview();
  await make().checkReview();
  assert.equal(state.mails.length, 1);
  assert.equal(state.mails[0].subject, 'OpenFumes: 10 photos are ready for the reader');
  assert.ok(state.mails[0].text.includes('Download for review'));
  ready = { count: 0, due: false }; // downloaded
  await it.checkReview();
  ready = { count: 11, due: true };
  await it.checkReview();
  assert.equal(state.mails.length, 2);
});
