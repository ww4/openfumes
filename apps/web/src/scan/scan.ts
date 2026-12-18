import type { Scanned } from './understand.js';
import type { Answer } from './worker.js';

let worker: Worker | null = null;
let last: Promise<unknown> = Promise.resolve();

/** Read a photo of a pump or a receipt on this device. One at a time. Rejects when the photo cannot be read at all. */
export function scanPhoto(photo: Blob): Promise<Scanned> {
  const run = last.then(() => ask(photo));
  last = run.catch(() => {});
  return run;
}

function ask(photo: Blob): Promise<Scanned> {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const current = worker;
  return new Promise((resolve, reject) => {
    current.onmessage = ({ data }: MessageEvent<Answer>) => (data.ok ? resolve(data.scanned) : reject(new Error(data.error)));
    current.onerror = (event) => {
      stopScanning();
      reject(new Error(event.message || 'The text reader did not start'));
    };
    current.postMessage(photo);
  });
}

/** Set the reader up before a photo is taken, so that reading it starts at once. Its files must be saved already. */
export function warmScanner(): void {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.postMessage('warm');
}

/** Give back the memory the reader uses, about 100 MB. It starts again when needed. */
export function stopScanning(): void {
  worker?.terminate();
  worker = null;
  last = Promise.resolve();
}
