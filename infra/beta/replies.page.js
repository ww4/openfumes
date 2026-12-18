// The Nostr section of the admin page: questions found on Nostr, drafts to post as the project account, and what to watch.
import { $, make, say } from './shell.js';

const when = (at) => new Date(typeof at === 'number' ? at * 1000 : at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const link = (href, text) => make('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });
const none = () => make('li', { className: 'empty', textContent: 'None' });
const lines = (id) => $(id).value.split('\n').map((l) => l.trim()).filter(Boolean);

async function ask(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data) throw new Error(data?.error ?? 'No answer. If your login ended, reload the page.');
  return data;
}

/** Drafts being edited are kept when the list is drawn again */
const typed = new Map();
let hasAccount = false;
/** The watch list is not filled in again while it is being changed */
let watchChanged = false;
let onCount = () => {};

const mine = () => [...document.querySelectorAll('#tab-nostr button, #r-watch button')];

async function act(path, body, done) {
  const off = mine().filter((b) => !b.disabled);
  for (const b of off) b.disabled = true;
  say('Working…');
  try {
    show(await ask(path, body));
    say(done);
    return true;
  } catch (error) {
    say(error.message, true);
    await ask('replies/list').then(show, () => {});
    return false;
  } finally {
    for (const b of off) if (b.isConnected) b.disabled = false;
    $('r-save').disabled = false;
    for (const b of document.querySelectorAll('.post-as')) b.disabled = !hasAccount;
  }
}

/** A confirmation inside the row, since posting can't be taken back */
function post(q) {
  const box = make('textarea', { rows: 4, maxLength: 2000, value: typed.get(q.id) ?? q.draft, oninput: () => typed.set(q.id, box.value) });
  box.setAttribute('aria-label', `Reply to ${q.author}`);
  const send = make('button', {
    type: 'button', className: 'post-as', textContent: 'Post as OpenFumes', disabled: !hasAccount,
    onclick: () => {
      const text = box.value.trim();
      if (!text) return say('Write a reply first.', true);
      if (!confirm(`Post this as OpenFumes, for everyone to see?\n\n${text}`)) return;
      void act('replies/post', { id: q.id, text }, 'Posted.').then((ok) => { if (ok) typed.delete(q.id); });
    },
  });
  const copy = make('button', { className: 'plain', textContent: 'Copy', type: 'button', onclick: () => navigator.clipboard.writeText(box.value).then(() => say('Copied. Paste it in your Nostr app.'), () => say('Copying did not work. Select the text instead.', true)) });
  const skip = make('button', { type: 'button', className: 'plain', textContent: 'Skip', onclick: () => act('replies/skip', { id: q.id }, 'Skipped. It is under Skipped if you change your mind.') });
  return [box, make('div', { className: 'row' }, send, copy, skip)];
}

function question(q, actions) {
  const context = q.context.length ? make('details', {}, make('summary', { textContent: 'In reply to' }),
    ...q.context.map((c) => make('div', { className: 'quoted' }, make('strong', { textContent: c.author }), make('p', { className: 'feedback', textContent: c.text }), link(c.link, 'Open')))) : '';
  return make('li', { className: 'question' },
    make('div', { className: 'who' }, link(q.authorLink, q.author), make('span', { className: 'quiet', textContent: when(q.at) }), link(q.link, 'Open on Nostr')),
    context,
    make('p', { className: 'feedback', textContent: q.text }),
    q.reason ? make('p', { className: 'quiet small', textContent: q.reason }) : '',
    ...actions(q));
}

function show(data) {
  hasAccount = data.account !== null;
  $('r-ready').hidden = false;
  $('r-no-account').hidden = hasAccount;
  $('r-account').textContent = hasAccount ? `Posting as ${data.account.slice(0, 16)}…` : '';
  $('r-last-run').textContent = data.lastRun ? `Last looked ${when(data.lastRun)}.${data.new ? ` ${data.new} still to draft.` : ''}` : 'It has not looked for questions yet.';
  const fill = (id, items, actions) => {
    $(`${id}-count`).textContent = items.length;
    $(id).replaceChildren(...(items.length ? items.map((q) => question(q, actions)) : [none()]));
  };
  fill('r-waiting', data.waiting, post);
  fill('r-mine', data.mine, post);
  $('r-open-count').textContent = data.waiting.length + data.mine.length;
  onCount(data.waiting.length + data.mine.length);
  fill('r-other', data.other, (q) => [make('div', { className: 'row' }, make('button', { type: 'button', className: 'plain', textContent: 'Answer it', onclick: () => act('replies/restore', { id: q.id }, 'It is under To answer now.') }))]);
  fill('r-posted', data.posted, (q) => [make('p', { className: 'feedback answer', textContent: q.posted }), make('p', { className: 'quiet small' }, `Posted ${when(q.done)}. `, link(q.replyLink, 'See the reply'))]);
  fill('r-skipped', data.skipped, (q) => [make('div', { className: 'row' }, make('button', { type: 'button', className: 'plain', textContent: 'Bring it back', onclick: () => act('replies/restore', { id: q.id }, 'It is back.') }))]);
  if (!watchChanged) {
    $('r-people').value = data.settings.people.join('\n');
    $('r-posts').value = data.settings.posts.join('\n');
    $('r-to-me').value = data.settings.toMe.join('\n');
    $('r-tags').value = (data.settings.tags ?? []).map((t) => `#${t}`).join('\n');
  }
}

/** Posts with a followed hashtag, to read. Asked for apart from the rest, because it goes out to the public relays. */
function showTagged({ tags, posts }) {
  $('r-tagged-count').textContent = tags.length ? posts.length : '';
  $('r-tagged-note').textContent = tags.length
    ? `The last 7 days of posts with ${tags.map((t) => `#${t}`).join(', ')}, newest first. Add or remove hashtags under Settings.`
    : 'No hashtags followed yet. Add some under Settings, in What to watch on Nostr.';
  $('r-tagged').replaceChildren(...(posts.length ? posts.map((p) => make('li', { className: 'question' },
    make('div', { className: 'who' }, link(p.authorLink, p.author), make('span', { className: 'quiet', textContent: when(p.at) }), link(p.link, 'Open on Nostr')),
    make('p', { className: 'feedback', textContent: p.text }),
    make('p', { className: 'quiet small', textContent: p.tags.map((t) => `#${t}`).join(' ') }))) : [none()]));
}
const loadTagged = () => ask('replies/tagged').then(showTagged, (error) => { $('r-tagged-note').textContent = `Could not look: ${error.message}`; });

export function startReplies(options = {}) {
  onCount = options.onCount ?? onCount;
  $('r-watch').oninput = () => { watchChanged = true; };
  $('r-watch').onsubmit = (event) => {
    event.preventDefault();
    void act('replies/watch', { people: lines('r-people'), posts: lines('r-posts'), toMe: lines('r-to-me'), tags: lines('r-tags') }, 'Saved. It looks again within 15 minutes.')
      .then((ok) => { if (ok) { watchChanged = false; void loadTagged(); } });
  };
  ask('replies/list').then(show, (error) => say(error.message, true));
  void loadTagged();
}
