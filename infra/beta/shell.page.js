// What the sections of the admin page share: finding things, making them, the note at the bottom of the screen, and the counts on the tabs.
export const $ = (id) => document.getElementById(id);

export const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};

let fade = null;
/** Say what just happened. It goes away after a while; a problem stays until the next thing happens or it is clicked. */
export const say = (text, bad = false) => {
  const box = $('message');
  clearTimeout(fade);
  box.textContent = text;
  box.hidden = !text;
  box.className = bad ? 'bad' : '';
  if (text && !bad) fade = setTimeout(() => { box.hidden = true; }, 6000);
};
document.addEventListener('click', (event) => { if (event.target === $('message')) $('message').hidden = true; });

/** The number on a tab, yellow when something waits */
export function count(tab, n) {
  const badge = $(`n-${tab}`);
  if (!badge) return;
  badge.textContent = n > 0 ? String(n) : '';
  badge.classList.toggle('hot', n > 0);
}
