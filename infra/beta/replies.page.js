const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};
const say = (text, bad = false) => {
  $('message').textContent = text;
  $('message').hidden = !text;
  $('message').className = bad ? 'bad' : '';
};
const when = (at) => new Date(typeof at === 'number' ? at * 1000 : at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const link = (href, text) => make('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });
const none = () => make('li', { className: 'quiet', textContent: 'None' });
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

async function act(path, body, done) {
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  say('Working…');
  try {
    show(await ask(path, body));
    say(done);
  } catch (error) {
    say(error.message, true);
    await ask('replies/list').then(show, () => {});
  }
}

function post(q) {
  const box = make('textarea', { rows: 4, maxLength: 2000, value: typed.get(q.id) ?? q.draft, oninput: () => typed.set(q.id, box.value) });
  box.setAttribute('aria-label', `Reply to ${q.author}`);
  const send = make('button', {
    textContent: 'Post as OpenFumes', disabled: !hasAccount,
    onclick: () => {
      const text = box.value.trim();
      if (!text) return say('Write a reply first', true);
      if (!confirm(`Post this as OpenFumes, for everyone to see?\n\n${text}`)) return;
      void act('replies/post', { id: q.id, text }, 'Posted.').then(() => typed.delete(q.id));
    },
  });
  const copy = make('button', { className: 'plain', textContent: 'Copy', type: 'button', onclick: () => navigator.clipboard.writeText(box.value).then(() => say('Copied. Paste it in your Nostr app.'), () => say('Copying did not work. Select the text instead.', true)) });
  const skip = make('button', { className: 'plain', textContent: 'Skip', onclick: () => act('replies/skip', { id: q.id }, 'Skipped. It is under Skipped if you change your mind.') });
  return [box, make('div', { className: 'row wrap' }, send, copy, skip)];
}

function question(q, actions) {
  const context = q.context.length ? make('details', {}, make('summary', { className: 'small', textContent: 'In reply to' }),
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
  $('ready').hidden = false;
  $('no-account').hidden = hasAccount;
  $('account').textContent = hasAccount ? `Posting as ${data.account.slice(0, 16)}…` : '';
  $('last-run').textContent = data.lastRun ? `Last looked ${when(data.lastRun)}.${data.new ? ` ${data.new} still to draft.` : ''}` : 'It has not looked for questions yet.';
  const fill = (id, items, actions) => {
    $(`${id}-count`).textContent = items.length;
    $(id).replaceChildren(...(items.length ? items.map((q) => question(q, actions)) : [none()]));
  };
  fill('waiting', data.waiting, post);
  fill('mine', data.mine, post);
  fill('other', data.other, (q) => [make('button', { className: 'plain', textContent: 'Answer it', onclick: () => act('replies/restore', { id: q.id }, 'It is under For you now.') })]);
  fill('posted', data.posted, (q) => [make('p', { className: 'feedback answer', textContent: q.posted }), make('p', { className: 'quiet small' }, `Posted ${when(q.done)}. `, link(q.replyLink, 'See the reply'))]);
  fill('skipped', data.skipped, (q) => [make('button', { className: 'plain', textContent: 'Bring it back', onclick: () => act('replies/restore', { id: q.id }, 'It is back.') })]);
  if (!$('watching').open) {
    $('people').value = data.settings.people.join('\n');
    $('posts').value = data.settings.posts.join('\n');
    $('to-me').value = data.settings.toMe.join('\n');
  }
}

$('watch').onsubmit = (event) => {
  event.preventDefault();
  void act('replies/watch', { people: lines('people'), posts: lines('posts'), toMe: lines('to-me') }, 'Saved. It looks again within 15 minutes.');
};

ask('replies/list').then((data) => { show(data); say(''); }, (error) => say(error.message, true));
