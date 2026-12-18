// Where every gas station in the country is, as dots on a canvas, with a ring the visitor moves to count the ones nearby.
// stations.bin has one number per station, its distance from the one before in a grid read row by row, seven bits to a byte.
const GRID_W = 2800, GRID_H = 1878, MILE = GRID_W / 2950;
const canvas = document.getElementById('us'), ctx = canvas.getContext('2d');
const xs = [], ys = [], ring = { x: 1971, y: 826 };
let scale = 1, dots;
canvas.width = GRID_W;
canvas.height = GRID_H;

function unpack(bytes) {
  for (let i = 0, at = 0; i < bytes.length;) {
    let step = 0, shift = 0, byte;
    do { byte = bytes[i++]; step |= (byte & 127) << shift; shift += 7; } while (byte & 128);
    at += step;
    xs.push(at % GRID_W);
    ys.push(Math.floor(at / GRID_W));
  }
}

/** Sized to what is shown, so a dot is still a dot on a phone. */
function layout() {
  canvas.width = Math.round(Math.min(GRID_W, canvas.clientWidth * Math.min(devicePixelRatio || 1, 3)));
  canvas.height = Math.round(canvas.width * GRID_H / GRID_W);
  scale = canvas.width / GRID_W;
  dots = document.createElement('canvas');
  dots.width = canvas.width;
  dots.height = canvas.height;
  const g = dots.getContext('2d'), size = Math.max(1.5, 2.6 * scale);
  g.fillStyle = 'rgba(255,255,255,.62)';
  for (let i = 0; i < xs.length; i++) g.fillRect(xs[i] * scale - size / 2, ys[i] * scale - size / 2, size, size);
  draw();
}

function draw() {
  if (!dots) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(dots, 0, 0);
  const alaska = ring.y > 1250 && ring.x < 680; // drawn at 36% of the size of the rest
  const radius = 50 * MILE * (alaska ? 0.36 : 1), size = Math.max(2, 3.4 * scale);
  let found = 0;
  ctx.fillStyle = ctx.strokeStyle = '#ffd21f';
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - ring.x, dy = ys[i] - ring.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    found += 1;
    ctx.fillRect(xs[i] * scale - size / 2, ys[i] * scale - size / 2, size, size);
  }
  ctx.lineWidth = Math.max(3, 5 * scale);
  ctx.beginPath();
  ctx.arc(ring.x * scale, ring.y * scale, (radius + 9) * scale, 0, 7);
  ctx.stroke();
  document.getElementById('n').textContent = found.toLocaleString('en-US');
}

const point = (e) => {
  const box = canvas.getBoundingClientRect();
  ring.x = (e.clientX - box.left) / box.width * GRID_W;
  ring.y = (e.clientY - box.top) / box.height * GRID_H;
  draw();
};
canvas.addEventListener('pointermove', point);
canvas.addEventListener('pointerdown', point);
canvas.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
  if (!step) return;
  e.preventDefault();
  ring.x += step[0];
  ring.y += step[1];
  draw();
});
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width && dots) { width = innerWidth; layout(); } });
fetch('stations.bin')
  .then((res) => { if (!res.ok) throw new Error(`stations.bin: ${res.status}`); return res.arrayBuffer(); })
  .then((data) => { unpack(new Uint8Array(data)); document.querySelector('.count').hidden = false; layout(); })
  .catch((error) => console.error('The station map did not load:', error));

const form = document.getElementById('request');
const email = document.getElementById('email');
const status = document.getElementById('status');
const button = form.querySelector('button');
const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', bad); };

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  email.value = email.value.trim();
  const valid = email.checkValidity();
  email.setAttribute('aria-invalid', String(!valid));
  if (!valid) {
    say('Enter an email address, such as name@example.com.', true);
    email.focus();
    return;
  }
  button.disabled = true;
  say('Sending your request…', false);
  try {
    const res = await fetch('/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (res.status === 429) throw new Error('Too many requests from your connection. Wait a minute, then try again.');
    if (res.status === 400) throw new Error("That email address doesn't look right. Check it and try again.");
    if (!res.ok) throw new Error('Your request was not saved. Try again in a few minutes.');
    const done = document.createElement('div');
    done.className = 'sent';
    done.tabIndex = -1;
    done.innerHTML = "<h3>Request received</h3><p>We'll email you a link when your spot opens. Open it on your phone and you're in.</p>";
    form.replaceChildren(done);
    done.focus({ preventScroll: true });
    document.dispatchEvent(new Event('requested'));
  } catch (error) {
    say(error instanceof TypeError ? "Couldn't reach OpenFumes. Check your connection and try again." : error.message, true);
    button.disabled = false;
  }
});

// A small red truck, one canvas pixel to a screen pixel, driven by the scroll position.
(() => {
  const drive = document.getElementById('drive'), cv = drive.querySelector('canvas'), g = cv.getContext('2d');
  const gauge = drive.querySelector('.gauge'), bars = [...gauge.querySelectorAll('i')], word = gauge.querySelector('em'), stop = document.getElementById('beta');
  const INK = '#1d1b2e', r = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  let x = 0, goal = 0, fuel = 1, facing = 1, filled = false, off = 0, awake = false, last = 0;

  function sprite(t, moving, empty) {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 66, 28);
    if (facing < 0) g.setTransform(-1, 0, 0, 1, 66, 0);
    const y = 27, u = y - (moving ? (t / 110 | 0) % 2 : 0), X = 14;
    r(INK, X + 17, u - 23, 18, 12); r('#e02b20', X + 18, u - 22, 15, 11); r('#bfe9f5', X + 20, u - 20, 5, 6); r('#bfe9f5', X + 27, u - 20, 6, 6); r('#fff', X + 21, u - 20, 1, 3); r('#fff', X + 29, u - 20, 1, 3);
    r(INK, X - 1, u - 15, 50, 11); r('#e02b20', X, u - 14, 48, 9); r('#ff6a55', X, u - 14, 17, 1); r('#ff6a55', X + 34, u - 14, 13, 1); r('#fdf9e7', X, u - 10, 48, 2); r('#9c1710', X, u - 6, 48, 1); r(INK, X + 26, u - 14, 1, 8);
    r('#ffcf33', X + 46, u - 13, 2, 3); r('#b9bccb', X + 47, u - 7, 3, 2); r('#b9bccb', X - 2, u - 7, 3, 2);
    r(INK, X + 5, u - 22, 8, 8); r('#d79a54', X + 6, u - 21, 6, 7); r('#8a5a2c', X + 5, u - 21, 2, 4); r(INK, X + 10, u - 19, 1, 1); r('#d79a54', X + 12, u - 18, 2, 2); r(INK, X + 13, u - 18, 1, 1);
    const spin = (x / 3 | 0) & 3;
    for (const w of [9, 37]) { r(INK, X + w - 4, y - 8, 9, 8); r(INK, X + w - 3, y - 9, 7, 10); r('#b9bccb', X + w - 1, y - 5, 3, 3); r('#fff', X + w - 1 + (spin === 1 || spin === 2 ? 2 : 0), y - 5 + (spin > 1 ? 2 : 0), 1, 1); }
    if (moving) for (let i = 0; i < 2; i++) { const a = (t / 500 + i / 2) % 1, s = 2 + a * 3 | 0; r(empty ? '#6b7480' : '#b7c0ca', 10 - a * 10 | 0, y - 7 - a * 6 | 0, s, s); }
  }
  function measure() {
    const road = Math.max(1, stop.getBoundingClientRect().top + scrollY - innerHeight * .45);
    const p = Math.min(1, Math.max(0, scrollY / road));
    goal = p * Math.max(0, drive.clientWidth - 66 - 170); // leaves room for the gauge at its widest
    fuel = filled ? 1 : 1 - p;
    const n = Math.ceil(fuel * 8 - .02);
    bars.forEach((b, i) => b.classList.toggle('on', i < n)); gauge.classList.toggle('low', n < 3);
    word.textContent = filled ? 'Filled up!' : n === 0 ? 'Out of gas' : n < 3 ? 'Running on fumes' : '';
  }
  function frame(t) {
    const dt = Math.min(50, t - last || 16); last = t;
    if (filled) off += dt * .22;
    const d = goal - x; if (Math.abs(d) > 1) facing = d > 0 ? 1 : -1;
    x = Math.abs(d) < .4 ? goal : x + d * Math.min(1, dt / 120);
    const moving = x !== goal || (filled && off < innerWidth);
    if (filled) facing = 1;
    sprite(t, moving, fuel < .03);
    cv.style.transform = `translateX(${Math.round(x + off)}px)`;
    if (moving) requestAnimationFrame(frame); else awake = false;
  }
  const wake = () => {
    if (!drive.clientWidth) return; // the style sheet leaves it out on small screens
    measure(); if (!awake) { awake = true; last = performance.now(); requestAnimationFrame(frame); }
  };
  addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake);
  document.addEventListener('requested', () => { filled = true; wake(); });
  wake();
})();
