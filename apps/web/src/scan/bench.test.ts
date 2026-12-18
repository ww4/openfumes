// @vitest-environment node
// The reader against real photos, for reviewing the photos testers sent (see docs/scan-review.md). Skipped unless asked:
//   SCAN_DIR=<folder of .jpg, each with an optional <name>.json of the right prices, {"regular": 3099}>
//   SYNTH=1 and SYNTH2=1 add harder copies of fixtures/pump.jpg: wider, turned, blurred, dim.
//   BENCH_OUT=<file> writes one line a photo: name, kind, right/expected, wrong, prices read, seconds.
//   DUMP=1 with LOG=<file> also writes the text the reader found in each photo.
// Photos sent by testers are private. They never go in this repository.
import { appendFileSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import jpeg from 'jpeg-js';
import * as ort from 'onnxruntime-web';
import characters from './models/characters.json';
import { readText, type Network, type Pixels } from './ocr.js';
import { understand } from './understand.js';

const here = (p: string) => new URL(p, import.meta.url);
/** How often each network ran for the photo being read, how long it took in all, and on how many pixels */
const spent = { find: { runs: 0, ms: 0, px: 0 }, read: { runs: 0, ms: 0, px: 0 } };
async function network(path: string, name: keyof typeof spent): Promise<Network> {
  const session = await ort.InferenceSession.create(await readFile(here(path)));
  return async ({ data, dims }) => {
    const started = performance.now();
    const result = (await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', data, dims) }))[session.outputNames[0]!]!;
    spent[name].runs++;
    spent[name].px += dims[2]! * dims[3]!;
    spent[name].ms += performance.now() - started;
    return { data: result.data as Float32Array, dims: result.dims };
  };
}

/** Put the photo, scaled by s, at (fx, fy) of a W x H frame filled with a dull noisy texture. */
function frame(src: Pixels, W: number, H: number, s: number, fx: number, fy: number): Pixels {
  const out = new Uint8Array(W * H * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < W * H; i++) { const g = 90 + rnd() * 40; out[i * 4] = g; out[i * 4 + 1] = g * 0.95; out[i * 4 + 2] = g * 0.9; out[i * 4 + 3] = 255; }
  const [w, h] = [Math.round(src.width * s), Math.round(src.height * s)];
  const [ox, oy] = [Math.round((W - w) * fx), Math.round((H - h) * fy)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(src.width - 1, Math.floor(x / s)), sy = Math.min(src.height - 1, Math.floor(y / s));
    const a = (sy * src.width + sx) * 4, b = ((oy + y) * W + ox + x) * 4;
    out[b] = src.data[a]!; out[b + 1] = src.data[a + 1]!; out[b + 2] = src.data[a + 2]!;
  }
  return { data: out, width: W, height: H };
}

function at(p: Pixels, x: number, y: number, c: number) { x = Math.min(p.width - 1, Math.max(0, x | 0)); y = Math.min(p.height - 1, Math.max(0, y | 0)); return p.data[(y * p.width + x) * 4 + c]!; }
/** Rotate by deg, squeeze one side (yaw: right side shorter), tilt (pitch: top narrower). Inverse mapping, nearest. */
function warp(p: Pixels, deg: number, yaw: number, pitch: number): Pixels {
  const { width: W, height: H } = p; const out = new Uint8Array(W * H * 4); const r = (deg * Math.PI) / 180;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let u = x - W / 2, v = y - H / 2;
    [u, v] = [u * Math.cos(r) + v * Math.sin(r), -u * Math.sin(r) + v * Math.cos(r)];
    const k = 1 + yaw * (u / W) * 2 + pitch * (-v / H) * 2; // >1 farther = smaller
    u *= k; v *= k;
    const o = (y * W + x) * 4; for (let c = 0; c < 3; c++) out[o + c] = at(p, u + W / 2, v + H / 2, c); out[o + 3] = 255;
  }
  return { data: out, width: W, height: H };
}
function blur(p: Pixels, r: number): Pixels {
  let cur = p;
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const out = new Uint8Array(cur.width * cur.height * 4);
    for (let y = 0; y < cur.height; y++) for (let x = 0; x < cur.width; x++) for (let c = 0; c < 4; c++) {
      let s = 0; for (let i = -r; i <= r; i++) s += at(cur, x + i * dx!, y + i * dy!, c === 3 ? 0 : c);
      out[(y * cur.width + x) * 4 + c] = c === 3 ? 255 : s / (2 * r + 1);
    }
    cur = { data: out, width: cur.width, height: cur.height };
  }
  return cur;
}
function tone(p: Pixels, k: number, add: number): Pixels { const d = new Uint8Array(p.data.length); for (let i = 0; i < d.length; i++) d[i] = i % 4 === 3 ? 255 : p.data[i]! * k + add; return { ...p, data: d }; }
function glare(p: Pixels): Pixels { const d = new Uint8Array(p.data); for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) { const g = Math.max(0, 1 - Math.abs((x - 0.55 * p.width) + 0.6 * (y - 0.4 * p.height)) / 70); for (let c = 0; c < 3; c++) { const o = (y * p.width + x) * 4 + c; d[o] = d[o]! + (255 - d[o]!) * g * 0.85; } } return { ...p, data: d }; }

const log = (...a: unknown[]) => appendFileSync(process.env.LOG ?? '/dev/null', a.join(' ') + '\n');
test.skipIf(!process.env.SCAN_DIR && !process.env.SYNTH && !process.env.SYNTH2)('the reader against a folder of photos', async () => {
  const reader = { find: await network('./models/find-text.onnx', 'find'), read: await network('./models/read-text.onnx', 'read'), characters };
  const cases: { name: string; photo: () => Promise<Pixels>; want?: Record<string, number> }[] = [];
  if (process.env.SYNTH) {
    const pump = jpeg.decode(await readFile(here('./fixtures/pump.jpg')), { useTArray: true });
    const want = { regular: 3899, midgrade: 4299, premium: 5099 };
    cases.push({ name: 'pump as is', photo: async () => pump, want });
    for (const [W, H, s] of [[2400, 1800, 1], [3200, 2400, 1], [4000, 3000, 1], [4000, 3000, 1.4], [3000, 4000, 1.4], [2000, 1500, 0.8]] as const)
      cases.push({ name: `pump at ${s}x in ${W}x${H}`, photo: async () => frame(pump, W, H, s, 0.5, 0.6), want });
  }
  if (process.env.SYNTH2) {
    const pump = jpeg.decode(await readFile(here('./fixtures/pump.jpg')), { useTArray: true });
    const want = { regular: 3899, midgrade: 4299, premium: 5099 };
    for (const [name, f] of [
      ['turned 6deg', (p: Pixels) => warp(p, 6, 0, 0)], ['turned -12deg', (p: Pixels) => warp(p, -12, 0, 0)],
      ['side angle 25deg', (p: Pixels) => warp(p, 0, 0.25, 0)], ['side angle 40deg', (p: Pixels) => warp(p, 0, 0.4, 0)],
      ['looking up', (p: Pixels) => warp(p, 0, 0, 0.3)], ['blur 2', (p: Pixels) => blur(p, 2)], ['blur 4', (p: Pixels) => blur(p, 4)],
      ['dim low contrast', (p: Pixels) => tone(p, 0.45, 40)], ['glare band', (p: Pixels) => glare(p)],
      ['side 25 + blur 2 + 4000 frame', (p: Pixels) => frame(blur(warp(p, 4, 0.25, 0), 2), 4000, 3000, 1, 0.5, 0.6)],
    ] as const) cases.push({ name, photo: async () => f(pump), want });
  }
  if (process.env.SCAN_DIR) {
    const dir = process.env.SCAN_DIR;
    for (const f of (await readdir(dir)).filter((f) => /\.jpe?g$/i.test(f)).sort()) {
      const want = await readFile(`${dir}/${f.replace(/\.\w+$/, '.json')}`, 'utf8').then(JSON.parse, () => undefined);
      cases.push({ name: f, photo: async () => jpeg.decode(await readFile(`${dir}/${f}`), { useTArray: true, maxMemoryUsageInMB: 2048, maxResolutionInMP: 200 }), want });
    }
  }
  const rows: string[] = [];
  for (const c of cases) {
    for (const s of Object.values(spent)) Object.assign(s, { runs: 0, ms: 0, px: 0 });
    // Decoding the JPEG is left out of the time: on a phone the browser does it, far faster than here.
    const pic = await c.photo();
    const t = Date.now();
    if (process.env.DUMP) for (const p of await readText(await c.photo(), reader)) if (/\d/.test(p.text) || /[A-Z]{3}/.test(p.text)) log('  ', JSON.stringify(p.text), p.score.toFixed(2), Math.round(p.x), Math.round(p.y), Math.round(p.width) + 'x' + Math.round(p.height), p.angle.toFixed(2));
    const s = await understand(pic, { takenAt: null, at: null }, reader);
    const got = s.kind === 'pump' || s.kind === 'sign' ? Object.fromEntries(s.prices.map((p) => [p.fuel, p.mills])) : s.kind === 'receipt' ? { [s.receipt.fuel ?? '?']: s.receipt.mills } : {};
    const right = c.want ? Object.entries(c.want).filter(([k, v]) => got[k] === v).length : NaN;
    const wrong = c.want ? Object.entries(got).filter(([k, v]) => c.want![k] !== undefined && c.want![k] !== v).length : NaN;
    rows.push(`${c.name}\t${s.kind}\t${right}/${c.want ? Object.keys(c.want).length : '?'}\twrong=${wrong}\t${JSON.stringify(got)}\t${((Date.now() - t) / 1000).toFixed(1)}s\tfind ${spent.find.runs}x ${(spent.find.ms / 1000).toFixed(1)}s ${(spent.find.px / 1e6).toFixed(1)}MP\tread ${spent.read.runs}x ${(spent.read.ms / 1000).toFixed(1)}s`);
    log(rows.at(-1));
  }
  if (process.env.BENCH_OUT) await writeFile(process.env.BENCH_OUT, rows.join('\n') + '\n');
}, 3_600_000);
