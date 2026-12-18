// Reads photos away from the page, so it stays responsive. The photo, and everything written on it other than what
// `understand` picks out, stays in here: nothing is stored or sent.
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import characters from './models/characters.json';
import findUrl from './models/find-text.onnx?url';
import readUrl from './models/read-text.onnx?url';
import type { Network, Pixels, Reader } from './ocr.js';
import { photoNote } from './photoNote.js';
import { understand, type Scanned } from './understand.js';

export type Answer = { ok: true; scanned: Scanned } | { ok: false; error: string };

/** A sign across the road is small in a photo, so most of its detail is kept. Phones can hold this much in memory. */
const MAX_SIDE = 4096;

ort.env.wasm.numThreads = 1; // more need headers that would block the map's images
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

async function network(url: string): Promise<Network> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The text reader answered ${res.status}`);
  const session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'] });
  const [input, output] = [session.inputNames[0]!, session.outputNames[0]!];
  return async ({ data, dims }) => {
    const result = (await session.run({ [input]: new ort.Tensor('float32', data, dims) }))[output]!;
    return { data: result.data as Float32Array, dims: result.dims };
  };
}

let loading: Promise<Reader> | null = null;

function load(): Promise<Reader> {
  // One after the other: the runtime sets itself up with the first.
  loading ??= (async () => ({ find: await network(findUrl), read: await network(readUrl), characters }))();
  loading.catch(() => { loading = null; });
  return loading;
}

async function pixels(photo: Blob): Promise<Pixels> {
  const image = await createImageBitmap(photo);
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const [width, height] = [Math.round(image.width * scale), Math.round(image.height * scale)];
  const canvas = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!canvas) throw new Error('No canvas');
  canvas.imageSmoothingQuality = 'high';
  canvas.drawImage(image, 0, 0, width, height);
  image.close();
  return canvas.getImageData(0, 0, width, height);
}

self.onmessage = async ({ data: photo }: MessageEvent<Blob | 'warm'>) => {
  // Getting ready before the photo is taken: the networks take a moment to set up.
  if (photo === 'warm') return void load().catch(() => {}); // tried again with the photo
  let answer: Answer;
  try {
    const note = photoNote(await photo.slice(0, 256 * 1024).arrayBuffer());
    const [reader, picture] = await Promise.all([load(), pixels(photo)]);
    answer = { ok: true, scanned: await understand(picture, note, reader) };
  } catch (error) {
    answer = { ok: false, error: String(error) };
  }
  self.postMessage(answer);
};
