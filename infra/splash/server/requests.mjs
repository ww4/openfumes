// Keeps requests for beta access, and the feedback people send from the app: one JSON line each, in a file for each. Its group may read the file, for the page that approves people.
// Also keeps the photos that testers choose to send when the app read one wrong, for 90 days, to make the reader better.
// Where the service's umask is 0077, only it and root can.
// No visitor addresses are stored. Run by openfumes-beta.service, reached only through nginx.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = process.env.REQUESTS_FILE;
/** Left out, there is no feedback form to serve. */
const FEEDBACK = process.env.FEEDBACK_FILE;
/** Left out, no photos are taken */
const PHOTOS = process.env.PHOTOS_DIR;
const PORT = Number(process.env.PORT || 4190);
const MAX_PHOTO = 8 * 1024 * 1024;
const MAX_PHOTOS = 2 * 1024 * 1024 * 1024; // in all
/** Far more than testers send. Anyone can reach this, so it keeps one day's uploads from filling the space for the rest. */
const MAX_PHOTOS_A_DAY = 300;
const KEEP_PHOTOS_MS = 90 * 24 * 3600 * 1000;
const MAX_ABOUT = 4096;
const MAX_BODY = 16384;
const MAX_FEEDBACK = 20 * 1024 * 1024; // in all
const MAX_REQUESTS = 20000;
const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;
if (!FILE) throw new Error('REQUESTS_FILE is not set');

const text = (value, max) => (typeof value === 'string' ? value : '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, max);
const known = new Set();
if (existsSync(FILE)) {
  for (const line of readFileSync(FILE, 'utf8').split('\n')) {
    try { known.add(JSON.parse(line).email.toLowerCase()); } catch { /* a blank or half-written line */ }
  }
}

/** Returns the answer's status. Line breaks in the message stay, and so does what joins parts of an emoji. */
function keepFeedback(sent) {
  const message = (typeof sent.message === 'string' ? sent.message : '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]|(?!\u200d)[\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 5000);
  if (!message) return 400;
  if (existsSync(FEEDBACK) && statSync(FEEDBACK).size > MAX_FEEDBACK) {
    console.error('The feedback file is full');
    return 503;
  }
  try {
    const line = { id: randomUUID(), at: new Date().toISOString(), message, contact: text(sent.contact, 200), device: text(sent.device, 400) };
    appendFileSync(FEEDBACK, `${JSON.stringify(line)}\n`, { mode: 0o640, flush: true });
    return 204;
  } catch (error) {
    console.error(`Could not save feedback: ${error.code}`);
    return 500;
  }
}

/** Fuels and prices, as the app read them or as the driver typed them. Anything else is dropped. */
function pricesOf(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).flatMap((p) => (p && /^[a-z0-9_]{1,24}$/.test(p.fuel) && Number.isInteger(p.mills) && p.mills >= 0 && p.mills < 100000 ? [{ fuel: p.fuel, mills: p.mills }] : []));
}

/** What the app says about a photo: what it took it for, what it read, why it asked, and what the driver typed. */
function aboutPhoto(header) {
  let about = {};
  try { about = JSON.parse(header.length <= MAX_ABOUT ? header : '{}') ?? {}; } catch { /* kept without it */ }
  return {
    kind: ['pump', 'sign', 'nothing', 'unreadable'].includes(about.kind) ? about.kind : 'unknown',
    why: text(about.why, 40),
    read: pricesOf(about.read),
    typed: pricesOf(about.typed),
    device: text(about.device, 400),
    ...(text(about.error, 200) && { error: text(about.error, 200) }),
  };
}

function photosSize() {
  return readdirSync(PHOTOS).reduce((sum, name) => sum + statSync(join(PHOTOS, name)).size, 0);
}

/** How many photos came in the last 24 hours */
function photosToday() {
  const list = join(PHOTOS, 'photos.jsonl');
  if (!existsSync(list)) return 0;
  const since = Date.now() - 24 * 3600 * 1000;
  return readFileSync(list, 'utf8').split('\n').filter((line) => {
    try { return Date.parse(JSON.parse(line).at) >= since; } catch { return false; }
  }).length;
}

/** Returns the answer's status. Only a JPEG is kept; the app has already drawn it again, which leaves out where it was taken. */
function keepPhoto(body, header) {
  if (body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return 400;
  try {
    if (photosSize() + body.length > MAX_PHOTOS) {
      console.error('The photos are full');
      return 503;
    }
    if (photosToday() >= MAX_PHOTOS_A_DAY) {
      console.error('Too many photos today');
      return 503;
    }
    const id = randomUUID();
    writeFileSync(join(PHOTOS, `${id}.jpg`), body, { mode: 0o640, flush: true });
    const line = { id, at: new Date().toISOString(), ...aboutPhoto(header) };
    appendFileSync(join(PHOTOS, 'photos.jsonl'), `${JSON.stringify(line)}\n`, { mode: 0o640, flush: true });
    return 204;
  } catch (error) {
    console.error(`Could not save a photo: ${error.code}`);
    return 500;
  }
}

/** Photos go after 90 days, and so do the lines about them. */
function forgetOldPhotos() {
  const before = Date.now() - KEEP_PHOTOS_MS;
  try {
    for (const name of readdirSync(PHOTOS)) {
      if (name.endsWith('.jpg') && statSync(join(PHOTOS, name)).mtimeMs < before) rmSync(join(PHOTOS, name));
    }
    const list = join(PHOTOS, 'photos.jsonl');
    if (!existsSync(list)) return;
    const kept = readFileSync(list, 'utf8').split('\n').filter((line) => {
      try { return Date.parse(JSON.parse(line).at) >= before; } catch { return false; }
    });
    writeFileSync(`${list}.tmp`, kept.map((line) => `${line}\n`).join(''), { mode: 0o640, flush: true });
    renameSync(`${list}.tmp`, list);
  } catch (error) {
    console.error(`Could not forget old photos: ${error.code ?? error}`);
  }
}

if (PHOTOS) {
  mkdirSync(PHOTOS, { recursive: true, mode: 0o750 });
  forgetOldPhotos();
  setInterval(forgetOldPhotos, 6 * 3600 * 1000).unref();
}

createServer((req, res) => {
  const answer = (code) => { res.writeHead(code, { 'cache-control': 'no-store' }); res.end(); };
  if (req.method === 'POST' && req.url === '/scan-photo' && PHOTOS) {
    if (req.headers['content-type'] !== 'image/jpeg') return answer(415);
    const chunks = [];
    let size = 0;
    req.on('error', () => {});
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_PHOTO) { answer(413); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => answer(keepPhoto(Buffer.concat(chunks), String(req.headers['x-scan'] ?? ''))));
    return;
  }
  const isFeedback = req.url === '/feedback' && Boolean(FEEDBACK);
  if (req.method !== 'POST' || (req.url !== '/request' && !isFeedback)) return answer(404);
  let body = '';
  let size = 0;
  req.on('error', () => {});
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) { answer(413); req.destroy(); } else body += chunk;
  });
  req.on('end', () => {
    let sent;
    try { sent = JSON.parse(body); } catch { return answer(400); }
    if (sent === null || typeof sent !== 'object') return answer(400);
    // People never see this field, so only a bot fills it in. It is told the same as everyone else.
    if (sent.website) return answer(204);
    if (isFeedback) return answer(keepFeedback(sent));
    const email = text(sent.email, 200);
    if (!EMAIL.test(email)) return answer(400);
    // Asking twice looks the same as asking once, so nobody can find out who is on the list.
    if (known.has(email.toLowerCase())) return answer(204);
    if (known.size >= MAX_REQUESTS) { console.error('The list is full'); return answer(503); }
    try {
      appendFileSync(FILE, `${JSON.stringify({ at: new Date().toISOString(), email, area: text(sent.area, 80) })}\n`, { mode: 0o640, flush: true });
    } catch (error) {
      console.error(`Could not save a request: ${error.code}`);
      return answer(500);
    }
    known.add(email.toLowerCase());
    answer(204);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Ready with ${known.size} requests`));
