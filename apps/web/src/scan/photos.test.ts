// @vitest-environment node
// Photos through the real networks: a pump that showed $3.899 for regular, a made-up receipt that says $3.099, and signs.
import { readFile } from 'node:fs/promises';
import jpeg from 'jpeg-js';
import * as ort from 'onnxruntime-web';
import characters from './models/characters.json';
import type { Network } from './ocr.js';
import { understand } from './understand.js';

const open = (path: string) => readFile(new URL(path, import.meta.url));

async function network(path: string): Promise<Network> {
  const session = await ort.InferenceSession.create(await open(path));
  return async ({ data, dims }) => {
    const result = (await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', data, dims) }))[session.outputNames[0]!]!;
    return { data: result.data as Float32Array, dims: result.dims };
  };
}
async function scan(path: string) {
  const reader = { find: await network('./models/find-text.onnx'), read: await network('./models/read-text.onnx'), characters };
  return understand(jpeg.decode(await open(path), { useTArray: true }), { takenAt: null, at: null }, reader);
}

test('reads every grade on the pump, ethanol-free REC 90 too', async () => {
  expect(await scan('./fixtures/pump.jpg')).toMatchObject({
    kind: 'pump',
    prices: expect.toSatisfy((prices: { fuel: string; mills: number }[]) => {
      expect(Object.fromEntries(prices.map((p) => [p.fuel, p.mills]))).toEqual({ ethanol_free: 5099, regular: 3899, midgrade: 4299, premium: 5099 });
      return true;
    }),
  });
}, 60_000);

test('reads the price, time and place on the receipt', async () => {
  expect(await scan('./fixtures/receipt.jpg')).toEqual({
    kind: 'receipt', takenAt: null,
    receipt: {
      fuel: 'regular', mills: 3099, adds: true, payment: 'credit', discount: false, printed: Date.UTC(2026, 11, 8, 7, 41) / 1000,
      name: 'Prairie Fuels', street: '1200 OAK STREET',
    },
  });
}, 60_000);

test.each([
  ['shell-day', { regular: 2119, midgrade: 2219, premium: 2249 }],
  ['shell-night', { regular: 2599, midgrade: 2699, premium: 2819 }],
])('reads the prices on the sign %s, and leaves out what it cannot read', async (name, right) => {
  const scanned = await scan(`./fixtures/${name}.jpg`);
  if (scanned.kind !== 'sign') throw new Error(`Took the sign for ${scanned.kind}`);
  const read = Object.fromEntries(scanned.prices.map((p) => [p.fuel, p.mills]));
  expect(read).toMatchObject({ regular: right.regular, midgrade: right.midgrade });
  expect(right).toMatchObject(read);
}, 60_000);
