// Take the splash page's pictures of the app, from the app as it was just built.
//
//   CHROMIUM=/path/to/chromium node take.mjs <built web app> <folder for the pictures>
//
// The app runs in a headless browser against this script, which answers with the stations and example prices in
// demo.json. Nothing it does reaches a relay. Whatever is missing from a screen stops the script, so a change to the
// app cannot quietly leave the splash page with a broken picture.
//
// The map's style, tiles, fonts and icons come from tiles/, so that the server's Nix build can take the pictures
// without the internet, from the very app it builds. TILES=save fetches them from OpenFreeMap instead and saves them
// there (update.sh does that). Without it, a map file that is not in tiles/ stops the script and says so.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const [web, out] = process.argv.slice(2);
if (!web || !out || !process.env.CHROMIUM) throw new Error('Usage: CHROMIUM=... node take.mjs <built web app> <output folder>');
const here = fileURLToPath(new URL('.', import.meta.url));
const site = join(here, '../site');
const sign = join(here, '../../../apps/web/src/scan/fixtures/shell-day.jpg');
const demo = JSON.parse(await readFile(join(here, 'demo.json'), 'utf8'));
const PHONE = { width: 390, height: 820 };
const HOME = { latitude: 38.2269, longitude: -85.7 };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const TILE_HOST = 'https://tiles.openfreemap.org/';
const tiles = join(here, 'tiles');
const saving = process.env.TILES === 'save';
const notSaved = new Set();

// The answers of the API, in the shape of apps/scorer/src/views.ts

const now = () => Math.floor(Date.now() / 1000);
const price = (fuel, mills, minutes, more) => ({ fuel, payment: 'credit', mills, observedAt: now() - minutes * 60, status: 'reported', freshness: 'fresh', evidence: null, ...more });

function station({ id, name, lat, lon, regular, minutes, confirmed }) {
  const status = confirmed ? 'confirmed' : 'reported';
  return {
    id, name, lat, lon, nameSource: 'osm', nameSuggestions: [], nameLinks: [], brand: null, pumps: [], estimate: {},
    potSats: 0, verifiedSats: 0, pledgeCount: 0,
    prices: regular ? [price('regular', regular, minutes, { status }), price('midgrade', regular + 450, minutes), price('premium', regular + 800, minutes), price('diesel', regular + 600, minutes)] : [],
  };
}

/** The station whose pump is wrong. It is made up, so that no real one is said to have a bad pump. */
const wrongPump = {
  ...station({ id: 'osm:node/1', name: 'Example Fuel Stop', lat: HOME.latitude, lon: HOME.longitude }),
  prices: [price('regular', 3099, 25, { evidence: 'receipt' }), price('midgrade', 3549, 25), price('premium', 3899, 25), price('diesel', 3699, 25)],
  pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: now() - 25 * 60, people: 2 }],
};

let showWrongPump = false;
function api(path) {
  if (path.startsWith('/v1/stations')) return [...demo.map.map(station), ...(showWrongPump ? [wrongPump] : [])];
  if (path === '/v1/route') {
    const { distanceM, durationS, line, stations } = demo.trip;
    const cheapest = Math.min(...stations.flatMap((s) => s.regular ?? []));
    return { distanceM, durationS, line, credit: null, stations: stations.map((s) => ({ ...station(s), alongM: s.alongM, offsetM: s.offsetM, cheapest: s.regular === cheapest })) };
  }
  return null;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname.startsWith('/v1/')) {
    const answer = api(pathname);
    res.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(answer ?? { message: 'Not in the demo' }));
    return;
  }
  // The emblem in the app's logo waits for permission, so pictures for the public page have the page's own logo.
  const [root, path] = pathname === '/logo.svg' ? [site, '/logo.svg']
    : pathname.startsWith('/splash/') ? [site, pathname.slice(7)]
    : pathname.startsWith('/shots/') ? [out, pathname.slice(6)]
    : pathname === '/card.html' ? [here, pathname]
    : [web, pathname === '/' ? '/index.html' : pathname];
  try {
    const file = await readFile(join(root, normalize(path)));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(file);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, '127.0.0.1');
await new Promise((ready) => server.once('listening', ready));
const origin = `http://127.0.0.1:${server.address().port}`;

// The browser, over its debugging protocol

const profile = await mkdtemp(join(tmpdir(), 'openfumes-screens-'));
const browser = spawn(process.env.CHROMIUM, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((found, failed) => {
  let said = '';
  browser.stderr.on('data', (chunk) => { said += chunk; const at = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(said); if (at) found(at[1]); });
  browser.once('exit', () => failed(new Error(`The browser did not start: ${said.slice(-500)}`)));
});
const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
const socket = new WebSocket(webSocketDebuggerUrl);
await new Promise((open) => socket.addEventListener('open', open));
let calls = 0;
const waiting = new Map();
socket.addEventListener('message', ({ data }) => {
  const { id, result, error, method, params } = JSON.parse(data);
  if (method === 'Fetch.requestPaused') mapFile(params).catch((e) => { notSaved.add(`${params.request.url} (${e.message})`); send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }).catch(() => {}); });
  if (!waiting.has(id)) return;
  const [done, failed] = waiting.get(id);
  waiting.delete(id);
  if (error) failed(new Error(error.message)); else done(result);
});
const send = (method, params = {}) => new Promise((done, failed) => { waiting.set(++calls, [done, failed]); socket.send(JSON.stringify({ id: calls, method, params })); });

/** A file of the map from tiles/, or when saving, from OpenFreeMap into tiles/. */
async function mapFile({ requestId, request }) {
  const path = new URL(request.url).pathname.slice(1);
  if (!path || path.split('/').includes('..')) throw new Error('not a map file');
  // The style and the tile set's description have no file ending, and the tiles go in a folder of the same name.
  const file = join(tiles, decodeURIComponent(path) + (extname(path) ? '' : '.json'));
  let body;
  if (saving) {
    const res = await fetch(request.url);
    if (!res.ok) throw new Error(`OpenFreeMap answered ${res.status}`);
    body = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  } else {
    body = await readFile(file).catch(() => null);
    if (!body) throw new Error('not in tiles/');
  }
  const type = { '.pbf': 'application/x-protobuf', '.png': 'image/png' }[extname(path)] ?? 'application/json';
  await send('Fetch.fulfillRequest', { requestId, responseCode: 200, body: body.toString('base64'),
    responseHeaders: [{ name: 'content-type', value: type }, { name: 'access-control-allow-origin', value: '*' }] }).catch((e) => {
    // The page went on before its answer came, as when the next screen opens. The file is here, so no picture has a hole.
    if (!/Invalid InterceptionId/.test(e.message)) throw e;
  });
}

/** Run code in the page. `until` waits for something to be there, and `button` finds one by how its text starts. */
async function page(code) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    awaitPromise: true, returnByValue: true,
    expression: `(async () => {
      const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
      const until = async (what, find, seconds = 20) => {
        for (let i = 0; i < seconds * 10; i++) { const found = find(); if (found) return found; await sleep(100); }
        throw new Error('Not on the screen: ' + what);
      };
      const all = (selector) => [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length > 0);
      const withText = (selector, text) => all(selector).find((e) => e.textContent.trim().startsWith(text));
      const button = (text) => until('the button ' + text, () => withText('button', text));
      const type = (input, text) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true })); };
      ${code}
    })()`,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

/** Map tiles and labels keep coming for a while after the page itself is done. */
async function settled() {
  await page(`await document.fonts.ready; let quiet = 0, seen = -1;
    for (let i = 0; i < 100 && quiet < 15; i++) { const n = performance.getEntriesByType('resource').length; quiet = n === seen ? quiet + 1 : 0; seen = n; await sleep(200); }`);
}

const sizes = {};
async function picture(name, clip = { x: 0, y: 0, ...PHONE }, density = 2) {
  const png = name.endsWith('.png');
  const { data } = await send('Page.captureScreenshot', { format: png ? 'png' : 'webp', ...(!png && { quality: 88 }), clip: { ...clip, scale: 1 } });
  await writeFile(join(out, name), Buffer.from(data, 'base64'));
  sizes[name] = [clip.width * density, clip.height * density];
  console.log(`${name} ${sizes[name].join('x')}`);
}
const screen = (width, height, deviceScaleFactor, mobile) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile });
const go = async (path) => { await send('Page.navigate', { url: origin + path }); await sleep(1000); };

try {
  await mkdir(out, { recursive: true });
  await send('Page.enable');
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  if (saving) await rm(tiles, { recursive: true, force: true });
  await send('Fetch.enable', { patterns: [{ urlPattern: TILE_HOST + '*', requestStage: 'Request' }] });
  await send('Browser.grantPermissions', { origin, permissions: ['geolocation'] });
  await send('Emulation.setGeolocationOverride', { ...HOME, accuracy: 20 });
  await screen(PHONE.width, PHONE.height, 2, true);
  const places = { [demo.trip.from]: demo.trip.line[0], [demo.trip.to]: demo.trip.line.at(-1) };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    // No relays, and the place search knows only this demo's places.
    window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 3; setTimeout(() => { this.onerror?.(new Event('error')); this.onclose?.(new CloseEvent('close')); }); } send() {} close() {} };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    const ask = window.fetch, places = ${JSON.stringify(places)};
    window.fetch = (what, how) => {
      const url = new URL(what.url ?? what, location.href);
      if (!url.hostname.includes('photon')) return ask(what, how);
      const [name, state] = (url.searchParams.get('q') ?? '').split(', ');
      const at = places[name + ', ' + state];
      const properties = at ? { osm_key: 'place', name, state } : { osm_key: 'highway', name: 'Main Street', city: 'Springfield' };
      return Promise.resolve(Response.json({ features: [{ geometry: { coordinates: at ?? [0, 0] }, properties }] }));
    };` });

  await go('/');
  // A first visit asks which account to use. Start fresh, as a newcomer without Nostr would, so the pictures show the app.
  await page(`(await button('Start fresh')).click();
    await until('the app without the welcome', () => !withText('button', 'Start fresh'));
    await until('the map', () => document.querySelector('canvas.maplibregl-canvas'));`);
  await settled();
  await picture('map.webp');

  await page(`(await button('Route')).click();
    const form = await until('the trip form', () => all('form.route-form')[0]);
    const [from, to] = form.querySelectorAll('input');
    type(from, ${JSON.stringify(demo.trip.from)}); type(to, ${JSON.stringify(demo.trip.to)});
    await sleep(800); form.requestSubmit();
    const only = await until('the stations on the trip', () => all('.check input')[0]);
    if (!only.checked) only.click();
    await until('the cheapest station', () => withText('.badge-sign', 'Cheapest'));`);
  await settled();
  await picture('trip.webp');

  showWrongPump = true;
  await go('/?pump');
  await page(`await until('the map', () => document.querySelector('canvas.maplibregl-canvas'));`);
  await settled();
  await picture('pump-warning.webp', await page(`(await button('List')).click();
    (await until('the station with the wrong pump', () => withText('.row-main', 'Example Fuel Stop'))).click();
    const warning = await until('the warning', () => withText('.warning', 'Check the pump'));
    await until('its address', () => document.body.textContent.includes('Springfield'));
    document.querySelector('.panel').style.borderRadius = 0; // only the sheet's middle is in the picture
    const top = warning.closest('section').getBoundingClientRect().top, end = all('.price-row')[0].getBoundingClientRect().bottom;
    return { x: 0, y: top - 14, width: 390, height: Math.round(end - top + 22) };`));

  await page(`(await button('Report prices')).click(); await until('the photo buttons', () => document.querySelector('input[type=file]'));`);
  const { root } = await send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: nodeIds.at(-1), files: [sign] });
  await picture('scan.webp', await page(`const read = await until('what the photo says', () => withText('.notice', 'Read 3 prices'), 120);
    const field = await until('the price field', () => all('input').find((i) => i.value.startsWith('2.11')));
    read.scrollIntoView({ block: 'center' }); await sleep(400);
    const top = read.getBoundingClientRect().top, end = field.getBoundingClientRect().bottom;
    return { x: 0, y: top - 8, width: 390, height: Math.round(end - top + 13) };`));

  // With a station open, the map is a strip above it. Its buttons, the map credits and the station must not overlap on
  // any common phone, and the buttons stay one column: the credits once sat on the location button there, and a second
  // column was not wanted.
  for (const [width, height, trucks] of [[360, 560], [360, 640], [360, 640, true], [375, 667], [412, 820], [412, 915, true]]) {
    await screen(width, height, 2, true);
    await page(`localStorage.setItem('openfumes-trucks', '${trucks ? 'yes' : 'no'}');`);
    await go('/');
    const overlaps = await page(`await until('the map', () => document.querySelector('canvas.maplibregl-canvas'));
      (await button('List')).click();
      (await until('a station', () => all('.row-main')[0])).click();
      await until('the station', () => withText('button', 'Close'));
      await sleep(600);
      const box = (e) => e.getBoundingClientRect();
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const buttons = all('.maplibregl-ctrl-top-right button');
      const credits = all('.maplibregl-ctrl-attrib-button')[0];
      const sheet = box(document.querySelector('.panel'));
      return [
        ...buttons.filter((b) => credits && hit(box(credits), box(b))).map((b) => 'the credits cover ' + b.getAttribute('aria-label')),
        ...buttons.filter((b) => box(b).bottom > sheet.top).map((b) => b.getAttribute('aria-label') + ' is under the station'),
        ...(credits && box(credits).bottom > sheet.top ? ['the credits are under the station'] : []),
        ...(new Set(buttons.map((b) => Math.round(box(b).left))).size > 1 ? ['the buttons are in more than one column'] : []),
      ];`);
    if (overlaps.length) throw new Error(`At ${width}x${height}${trucks ? ' in truck mode' : ''} with a station open: ${overlaps.join(', ')}`);
  }
  await page(`localStorage.removeItem('openfumes-trucks');`);

  await screen(1200, 630, 1, false);
  await go('/card.html');
  await settled();
  await picture('card.png', { x: 0, y: 0, width: 1200, height: 630 }, 1);
  if (notSaved.size) throw new Error(`These map files are not in infra/splash/screens/tiles, so the map in the pictures has holes. Take the pictures again with infra/splash/screens/update.sh, which saves them:\n${[...notSaved].join('\n')}`);
  await writeFile(join(out, 'sizes.json'), JSON.stringify(sizes));
} finally {
  browser.kill();
  server.close();
  await new Promise((gone) => { if (browser.exitCode !== null || browser.signalCode) gone(); else browser.once('exit', gone); });
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
