// Keeps requests for beta access, and the feedback people send from the app: one JSON line each, in a file for each. Its group may read the file, for the page that approves people.
// Where the service's umask is 0077, only it and root can.
// No visitor addresses are stored. Run by openfumes-beta.service, reached only through nginx.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';

const FILE = process.env.REQUESTS_FILE;
/** Left out, there is no feedback form to serve. */
const FEEDBACK = process.env.FEEDBACK_FILE;
const PORT = Number(process.env.PORT || 4190);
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

createServer((req, res) => {
  const answer = (code) => { res.writeHead(code, { 'cache-control': 'no-store' }); res.end(); };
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
