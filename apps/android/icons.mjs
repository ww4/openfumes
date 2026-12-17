// Makes the Android app's icons from the web app's logo. Run it after changing the logo:
// nix develop -c node apps/android/icons.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const res = (name) => fileURLToPath(new URL(`app/src/main/res/${name}`, import.meta.url));
const svg = readFileSync(fileURLToPath(new URL('../web/public/logo.svg', import.meta.url)), 'utf8');
const shapes = svg.slice(svg.indexOf('<g id="pump"'), svg.lastIndexOf('</svg>')).trim();
const [x, y, width, height] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);

/** The logo in the middle of a square, filling `share` of its height, as in apps/web/icons.mjs */
function square(share, ground = '') {
  const side = height / share;
  const [left, top] = [x + width / 2 - side / 2, y + height / 2 - side / 2];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${side} ${side}">
  ${ground ? `<rect x="${left}" y="${top}" width="${side}" height="${side}" fill="${ground}"/>` : ''}${shapes}
</svg>`;
}

const GROUND = '#fdf9e7';
const png = (name, size, source) => execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', res(name)], { input: source });

// Older phones show this one as it is.
png('mipmap-xxxhdpi/ic_launcher.png', 192, square(0.86, GROUND));
// Newer ones lay this over the cream and cut the pair to a shape of their own. Only the middle 66 of 108 parts is
// sure to stay, so the logo fills a little less than that.
png('mipmap-xxxhdpi/ic_launcher_foreground.png', 432, square(0.56));
// Shown while the app loads
png('drawable-nodpi/splash.png', 384, square(1));
