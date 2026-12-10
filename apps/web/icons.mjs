// Makes every icon from public/logo.svg. Run it after changing the logo: nix develop -c node apps/web/icons.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (name) => fileURLToPath(new URL(`public/${name}`, import.meta.url));
const svg = readFileSync(path('logo.svg'), 'utf8');
const shapes = svg.slice(svg.indexOf('<g id="pump"'), svg.lastIndexOf('</svg>')).trim();
const [x, y, width, height] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);

/** The logo in the middle of a square, filling `share` of its height. */
function square(share, ground = '') {
  const side = height / share;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x + width / 2 - side / 2} ${y + height / 2 - side / 2} ${side} ${side}">
  ${ground ? `<rect x="${x + width / 2 - side / 2}" y="${y + height / 2 - side / 2}" width="${side}" height="${side}" fill="${ground}"/>\n  ` : ''}${shapes}
</svg>
`;
}

/** Cream like the logo's own, which its dark outline stands out on */
const GROUND = '#fdf9e7';
const png = (name, size, source) => execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', path(name)], { input: source });

writeFileSync(path('icon.svg'), square(1));
png('icon-192.png', 192, square(0.86, GROUND));
png('icon-512.png', 512, square(0.86, GROUND));
png('apple-touch-icon.png', 180, square(0.84, GROUND));
// Phones cut these to a shape of their own. Only a circle of 80% across is sure to stay.
png('icon-maskable-512.png', 512, square(0.68, GROUND));
