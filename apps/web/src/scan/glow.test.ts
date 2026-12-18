import { glowingParts } from './understand.js';

/** A dark photo, with rectangles painted on it */
function photo(width: number, height: number, ...paint: [x: number, y: number, w: number, h: number, rgb: number[]][]) {
  const data = new Uint8ClampedArray(width * height * 4).fill(30);
  for (const [x0, y0, w, h, rgb] of paint) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...rgb, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}

test('the lit digits of a sign far away are found, with room around them for their names', () => {
  // Red digits 80 x 24 pixels at (600, 400) in a 1600 x 1200 photo
  const [part, ...rest] = glowingParts(photo(1600, 1200, [600, 400, 80, 24, [240, 30, 40]]));
  expect(rest).toEqual([]);
  expect(part!.x - part!.width / 2).toBeLessThan(600);
  expect(part!.x + part!.width / 2).toBeGreaterThan(680);
  expect(part!.y - part!.height / 2).toBeLessThan(400 - 24);
  expect(part!.width).toBeLessThan(400);
});

test('blue sky, white light and a few stray dots are not a sign', () => {
  expect(glowingParts(photo(1600, 1200, [0, 0, 1600, 300, [120, 170, 240]], [900, 600, 200, 100, [250, 250, 250]], [100, 900, 8, 8, [240, 30, 40]]))).toEqual([]);
});
