// Reads the text in a photo with two small neural networks, PP-OCRv6 tiny from PaddleOCR: one finds where there is
// text, the other reads one piece of it. Runs on the device. Works on plain pixels, so it runs the same in tests.

/** A photo as the browser's canvas gives it: four bytes per pixel, red first */
export interface Pixels {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** A piece of text and where it is in the photo, in pixels. `angle` is how far it is turned, in radians. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export interface TextPiece extends Box {
  text: string;
  /** How sure the reader is of its least certain character, from 0 to 1 */
  score: number;
  /** Where the middle of each character is along the box, from 0 to 1 */
  along: number[];
}

/** What the second network read in a box */
export type Reading = Pick<TextPiece, 'text' | 'score' | 'along'>;

/** Runs one network on one input, and gives back its output with its dimensions. */
export type Network = (input: { data: Float32Array; dims: number[] }) => Promise<{ data: Float32Array; dims: readonly number[] }>;

export interface Reader {
  find: Network;
  read: Network;
  /** The characters the second network knows, in its order */
  characters: string;
}

/** The longest side of what the first network looks at. Larger finds smaller text and takes longer. */
const FIND_SIZE = 1280;
const IS_TEXT = 0.2;
const MIN_BOX_SCORE = 0.4;
/** The first network marks only the core of each piece of text, so its boxes are grown by this */
const GROW = 1.4;
const MIN_CORE_PX = 3;
const MAX_PIECES = 150;
const LINE_HEIGHT = 48;
const MAX_LINE_WIDTH = 1600;

/** Read all text in a photo, or in one part of it, which finds smaller text there. */
export async function readText(photo: Pixels, reader: Reader, part: Box = whole(photo), size = FIND_SIZE): Promise<TextPiece[]> {
  const pieces: TextPiece[] = [];
  for (const box of turnedLikeTheRest(await findBoxes(photo, part, reader.find, size))) {
    const found = await readBox(photo, box, reader);
    if (found.text.trim()) pieces.push({ ...box, ...found });
  }
  return pieces;
}

/** Below this turn, in radians, text is taken as level */
const LEVEL = 0.08;

/**
 * A short piece, such as a price, has no direction of its own, so it is read level. In a photo taken at a slant,
 * where the long pieces such as the fuel names are turned, it is turned as they are: read level, a slanted price
 * loses a digit at a corner. Its upright box is what the turned piece fills.
 */
export function turnedLikeTheRest(boxes: readonly Box[]): Box[] {
  const tilts = boxes.filter((b) => b.width > 3 * b.height && Math.abs(b.angle) > LEVEL).map((b) => b.angle).sort((a, b) => a - b);
  // Only when most long pieces agree that the photo is turned
  const long = boxes.filter((b) => b.width > 3 * b.height).length;
  if (tilts.length === 0 || tilts.length < long / 2) return [...boxes];
  const angle = tilts[Math.floor(tilts.length / 2)]!;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)].map(Math.abs) as [number, number];
  const shrink = cos * cos - sin * sin;
  return boxes.map((box) => {
    if (box.angle !== 0 || shrink < 0.3) return box;
    const width = (box.width * cos - box.height * sin) / shrink;
    const height = (box.height * cos - box.width * sin) / shrink;
    return width > 0 && height > 0 ? { ...box, width, height, angle } : box;
  });
}

export function whole({ width, height }: Pixels): Box {
  return { x: width / 2, y: height / 2, width, height, angle: 0 };
}

async function findBoxes(photo: Pixels, part: Box, find: Network, size: number): Promise<Box[]> {
  const longest = Math.max(part.width, part.height);
  // A part is enlarged up to three times, because the network misses text of a few pixels.
  const scale = Math.min(longest < Math.max(photo.width, photo.height) ? 3 : 1, size / longest);
  const width = Math.max(32, Math.round((part.width * scale) / 32) * 32);
  const height = Math.max(32, Math.round((part.height * scale) / 32) * 32);
  const input = sample(photo, part, width, height, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const { data } = await find({ data: input, dims: [1, 3, height, width] });
  const [sx, sy] = [part.width / width, part.height / height];
  const [left, top] = [part.x - part.width / 2, part.y - part.height / 2];
  return boxesIn(data, width, height)
    .slice(0, MAX_PIECES)
    .map((b) => ({ x: left + b.x * sx, y: top + b.y * sy, width: b.width * sx, height: b.height * sy, angle: b.angle }));
}

/** Read the text in one box. A `softness` above 1 blurs it, which joins the dots of an LED display into strokes. */
export async function readBox(photo: Pixels, box: Box, { read, characters }: Reader, softness = 1): Promise<Reading> {
  const width = Math.min(MAX_LINE_WIDTH, Math.max(LINE_HEIGHT, Math.ceil((LINE_HEIGHT * box.width) / box.height / 8) * 8));
  const input = sample(photo, box, width, LINE_HEIGHT, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], softness);
  const { data, dims } = await read({ data: input, dims: [1, 3, LINE_HEIGHT, width] });
  return decode(data, dims[1]!, dims[2]!, characters);
}

/**
 * Cut a box out of the photo and straighten it, as the networks want it: blue, green and red planes, normalised.
 * This runs on every pixel the networks see, so what each column and row add is worked out once, and the inner loop
 * only adds and looks up. The arithmetic is the same as one point at a time, so the result is too.
 */
function sample(photo: Pixels, box: Box, width: number, height: number, mean: number[], std: number[], softness = 1): Float32Array {
  const out = new Float32Array(3 * width * height);
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  const stepX = box.width / width;
  const stepY = box.height / height;
  // Averaging a few points per pixel when shrinking keeps thin strokes.
  const taps = Math.min(4, Math.max(softness > 1 ? 3 : 1, Math.round(Math.max(stepX, stepY) * softness)));
  // Along the box (u) and across it (v), turned into steps in x and y of the photo
  const ux = new Float64Array(width * taps);
  const uy = new Float64Array(width * taps);
  for (let i = 0; i < width; i++) {
    for (let ti = 0; ti < taps; ti++) {
      const u = (i + 0.5 + ((ti + 0.5) / taps - 0.5) * softness) * stepX - box.width / 2;
      ux[i * taps + ti] = u * cos;
      uy[i * taps + ti] = u * sin;
    }
  }
  const vx = new Float64Array(height * taps);
  const vy = new Float64Array(height * taps);
  for (let j = 0; j < height; j++) {
    for (let tj = 0; tj < taps; tj++) {
      const v = (j + 0.5 + ((tj + 0.5) / taps - 0.5) * softness) * stepY - box.height / 2;
      vx[j * taps + tj] = v * sin;
      vy[j * taps + tj] = v * cos;
    }
  }
  const p = photo.data;
  const [lastX, lastY, row] = [photo.width - 1, photo.height - 1, photo.width];
  const n = 255 * taps * taps;
  const plane = width * height;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let tj = 0; tj < taps; tj++) {
        const across = j * taps + tj;
        for (let ti = 0; ti < taps; ti++) {
          const along = i * taps + ti;
          const x = box.x + ux[along]! - vx[across]! - 0.5;
          const y = box.y + uy[along]! + vy[across]! - 0.5;
          const x0 = Math.min(lastX, Math.max(0, Math.floor(x)));
          const y0 = Math.min(lastY, Math.max(0, Math.floor(y)));
          const x1 = Math.min(lastX, x0 + 1);
          const y1 = Math.min(lastY, y0 + 1);
          const fx = Math.min(1, Math.max(0, x - x0));
          const fy = Math.min(1, Math.max(0, y - y0));
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          const a = (y0 * row + x0) * 4;
          const c = (y0 * row + x1) * 4;
          const d = (y1 * row + x0) * 4;
          const e = (y1 * row + x1) * 4;
          r += p[a]! * w00 + p[c]! * w10 + p[d]! * w01 + p[e]! * w11;
          g += p[a + 1]! * w00 + p[c + 1]! * w10 + p[d + 1]! * w01 + p[e + 1]! * w11;
          b += p[a + 2]! * w00 + p[c + 2]! * w10 + p[d + 2]! * w01 + p[e + 2]! * w11;
        }
      }
      const at = j * width + i;
      out[at] = (b / n - mean[0]!) / std[0]!;
      out[at + plane] = (g / n - mean[1]!) / std[1]!;
      out[at + 2 * plane] = (r / n - mean[2]!) / std[2]!;
    }
  }
  return out;
}

/** Turn the first network's map of where there is text into boxes, one for each connected patch, top to bottom. */
export function boxesIn(map: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height);
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || map[start]! <= IS_TEXT) continue;
    const patch: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      patch.push(at);
      const [x, y] = [at % width, Math.floor(at / width)];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (seen[next] || map[next]! <= IS_TEXT) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    const score = patch.reduce((sum, at) => sum + map[at]!, 0) / patch.length;
    const box = score >= MIN_BOX_SCORE ? boxAround(patch, width) : null;
    if (box) boxes.push(box);
  }
  return boxes.sort((a, b) => a.y - b.y);
}

/** The turned rectangle around a patch, grown to cover the whole text. */
function boxAround(patch: number[], mapWidth: number): Box | null {
  let [mx, my] = [0, 0];
  for (const at of patch) {
    mx += at % mapWidth;
    my += Math.floor(at / mapWidth);
  }
  mx /= patch.length;
  my /= patch.length;
  let [xx, yy, xy] = [0, 0, 0];
  for (const at of patch) {
    const [dx, dy] = [(at % mapWidth) - mx, Math.floor(at / mapWidth) - my];
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  // A short piece, such as two digits, has no clear direction. Text is taken to run mostly from left to right.
  const tilt = 0.5 * Math.atan2(2 * xy, xx - yy);
  const angle = xx > 4 * yy && Math.abs(tilt) < Math.PI / 4 ? tilt : 0;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  let [minU, maxU, minV, maxV] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const at of patch) {
    const [dx, dy] = [(at % mapWidth) - mx, Math.floor(at / mapWidth) - my];
    const [u, v] = [dx * cos + dy * sin, dy * cos - dx * sin];
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const [w, h] = [maxU - minU + 1, maxV - minV + 1];
  if (Math.min(w, h) < MIN_CORE_PX) return null;
  const grow = (w * h * GROW) / (2 * (w + h));
  const [cu, cv] = [(minU + maxU) / 2, (minV + maxV) / 2];
  return { x: mx + cu * cos - cv * sin + 0.5, y: my + cu * sin + cv * cos + 0.5, width: w + 2 * grow, height: h + 2 * grow, angle };
}

/** Each step of the second network gives every character a chance, with "nothing" first. Repeats are one character. */
export function decode(data: Float32Array, steps: number, classes: number, characters: string): Reading {
  const known = [...characters];
  let text = '';
  const along: number[] = [];
  let score = 1;
  let last = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    for (let c = 1; c < classes; c++) if (data[t * classes + c]! > data[t * classes + best]!) best = c;
    if (best !== 0 && best !== last) {
      const character = known[best - 1] ?? ' ';
      text += character;
      for (let i = 0; i < character.length; i++) along.push((t + 0.5) / steps);
      score = Math.min(score, data[t * classes + best]!);
    }
    last = best;
  }
  return { text, score: text ? score : 0, along };
}
