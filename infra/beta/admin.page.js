import { compose, composeReply, DEFAULT_MESSAGE, fillIn, mailLink, MAX_REPLY, problemIn, reachBy, replyLink, toHtml } from './message.mjs';
import { startReplies } from './replies.js';
import { startOsm } from './osm.js';
import { $, count, make, say } from './shell.js';

const when = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
/** A Nostr address is long; the start and end are enough to recognise it. */
const shortNpub = (contact) => (/^npub1\w{20,}$/.test(contact ?? '') ? `${contact.slice(0, 12)}…${contact.slice(-6)}` : contact);
const none = (text = 'None') => make('li', { className: 'empty', textContent: text });

async function ask(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('No answer. If your login ended, reload the page.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? 'No answer. If your login ended, reload the page.');
  return data;
}

function button(label, path, body, done, quiet = false) {
  const b = make('button', { type: 'button', textContent: label, className: quiet ? 'plain' : '' });
  b.onclick = async () => {
    if (path === 'remove' && !confirm(`Remove ${body.email}?`)) return;
    b.disabled = true;
    try {
      show(await ask(path, body));
      say(done);
    } catch (error) {
      say(error.message, true);
      b.disabled = false;
    }
  };
  return b;
}

function invitation(message, person, appUrl, sender) {
  if (!sender) return make('a', { href: mailLink(message, person, appUrl), textContent: 'Email them' });
  const b = make('button', { type: 'button', textContent: person.emailed ? 'Email again' : 'Email them', className: person.emailed ? 'plain' : '' });
  b.onclick = () => openSend(message, person, appUrl, sender);
  return b;
}

/** Show the email exactly as it will go out, with the saved message, and send it only from there. */
function openSend(message, person, appUrl, sender) {
  const email = compose(message, person, appUrl);
  $('send-from').textContent = sender;
  $('send-to').textContent = person.email;
  $('send-subject').textContent = email.subject;
  $('send-body').innerHTML = email.html; // toHtml escapes everything that was typed
  $('send-before').hidden = !person.emailed;
  $('send-before').textContent = person.emailed ? `You emailed them ${when(person.emailed)}.` : '';
  $('send-unsaved').hidden = !isChanged();
  $('send-problem').textContent = '';
  $('send-go').disabled = false;
  $('send-go').onclick = async () => {
    $('send-go').disabled = true;
    $('send-problem').textContent = '';
    try {
      show(await ask('send', { email: person.email }));
      $('send').close();
      say(`Sent to ${person.email}.`);
    } catch (error) {
      $('send-problem').textContent = error.message;
      $('send-go').disabled = false;
    }
  };
  $('send').showModal();
}

/** The message as it is stored, who it is previewed for, and the app's address */
let saved = null;

const typed = () => ({ subject: $('subject').value, body: $('body').value });
const isChanged = () => saved !== null && (typed().subject !== saved.message.subject || typed().body !== saved.message.body);

function preview() {
  const message = typed();
  const problem = problemIn(message);
  const { person, appUrl } = saved;
  $('preview-for').textContent = person.email;
  $('preview-subject').textContent = fillIn(message.subject, person, appUrl);
  $('preview-body').innerHTML = toHtml(fillIn(message.body, person, appUrl)); // toHtml escapes everything that was typed
  $('message-problem').textContent = problem ?? (!saved.sender && mailLink(message, person, appUrl).length > 2000 ? 'This is long. Some mail apps cut a message off, so check it before you send it.' : '');
  $('save').disabled = !isChanged() || problem !== null;
  $('unsaved').hidden = !isChanged();
}

function showMessage(message, person, appUrl, sender) {
  // Someone may be in the middle of writing when the lists are shown again.
  const keep = isChanged();
  saved = { message, person, appUrl, sender };
  if (!keep) {
    $('subject').value = message.subject;
    $('body').value = message.body;
  }
  preview();
}

/** One person: their address, where they are and when they asked, then what can be done */
function personRow(person, controls) {
  const linked = person.keys === undefined ? null : person.keys === 0 ? 'link not opened yet' : `link opened on ${person.keys} ${person.keys === 1 ? 'phone' : 'phones'}`;
  const more = [person.area, person.at && `asked ${when(person.at)}`, person.emailed && `emailed ${when(person.emailed)}`, linked].filter(Boolean).join(' · ');
  return make('li', {},
    make('div', {}, make('strong', { textContent: person.email }), make('span', { className: 'quiet', textContent: more })),
    make('div', { className: 'row' }, ...controls(person)));
}

function fill(id, people, controls) {
  $(`${id}-count`).textContent = people.length;
  $(id).replaceChildren(...(people.length ? people.map((person) => personRow(person, controls)) : [none('Nobody')]));
}

/** For someone already emailed by hand. With invitation links, they may still need the email with theirs. */
const markEmailed = ({ email }) => button('Mark as emailed', 'emailed', { email }, `${email} is marked as emailed.`, true);

const VIA = { reported: 'sent reports before keys were approved', invite: 'opened the invitation for', request: 'asked in the app' };
const shortKey = (npub) => `${npub.slice(0, 12)}…${npub.slice(-6)}`;

/** A key: who it may be, how it came in, then what can be done */
function keyRow(k, controls) {
  const how = k.via === 'invite' ? `${VIA.invite} ${k.email}` : VIA[k.via] ?? (k.asked ? `asked ${when(k.asked)}` : '');
  const more = [k.contact && shortKey(k.npub), k.area, how, k.at && when(k.at)].filter(Boolean).join(' · ');
  return make('li', {},
    make('div', {}, make('strong', { textContent: k.contact || shortKey(k.npub) }), make('span', { className: 'quiet', textContent: more })),
    make('div', { className: 'row' }, ...controls(k)));
}

const keyWaiting = ({ pubkey }) => [button('Approve', 'keys/approve', { pubkey }, 'That key can send now.'), button('Decline', 'keys/decline', { pubkey }, 'That key was declined.', true)];

function fillKeys(keys) {
  for (const box of document.querySelectorAll('.keys')) box.hidden = !keys;
  if (!keys) return;
  const list = (id, rows, controls) => $(id).replaceChildren(...(rows.length ? rows.map((k) => keyRow(k, controls)) : [none('None')]));
  list('keys-waiting', keys.waiting, keyWaiting);
  list('keys-approved', keys.approved, ({ pubkey }) => [button('Remove', 'keys/remove', { pubkey }, 'That key can no longer send.', true)]);
  list('keys-declined', keys.declined, ({ pubkey }) => [button('Approve', 'keys/approve', { pubkey }, 'That key can send now.')]);
  $('keys-approved-count').textContent = keys.approved.length;
}

/** One piece of feedback, with what was written back under it. Short on the home view. */
function feedbackRow(f, short = false) {
  const what = make('div', {},
    make('p', { className: short ? 'feedback clamp' : 'feedback', textContent: f.message }),
    make('span', { className: 'quiet', textContent: [shortNpub(f.contact), when(f.at), f.device].filter(Boolean).join(' · ') }),
    ...(short ? [] : (f.answers ?? []).map(answered)));
  const act = make('div', { className: 'row' }, ...answerControl(f),
    f.done ? button('Not done', 'reopen', { id: f.id }, 'Back in Waiting.', true) : button('Done', 'done', { id: f.id }, 'Moved to Done.', true));
  return make('li', {}, what, act);
}

function fillFeedback(id, list) {
  $(`${id}-count`).textContent = list.length;
  $(id).replaceChildren(...(list.length ? list.map((f) => feedbackRow(f)) : [none(id === 'feedback' ? 'Nothing waiting.' : 'None')]));
}

/** What was written back, under the feedback it answers */
function answered(a) {
  return make('div', { className: 'answer' },
    make('span', { className: 'quiet', textContent: `You replied ${when(a.at)} to ${a.to}` }),
    make('p', { className: 'feedback', textContent: a.text }));
}

/** How to answer: an email from the page, the owner's own mail app without Postmark, or their Nostr profile. Nothing when they left no way. */
function answerControl(f) {
  const reach = reachBy(f.contact);
  if (reach?.npub) return [make('a', { href: `https://njump.me/${reach.npub}`, target: '_blank', rel: 'noopener', textContent: 'Reply on Nostr' })];
  if (!reach?.email) return [];
  const b = make('button', { type: 'button', textContent: f.answers?.length ? 'Reply again' : 'Reply' });
  b.onclick = () => openReply(f, reach.email);
  return [b];
}

/** Write a reply and see it as they will get it. Sent from the page with Postmark, or handed to the mail app without. */
function openReply(f, email) {
  const sender = saved?.sender ?? null;
  $('reply-to').textContent = email;
  $('reply-from').textContent = sender ?? 'your own mail app';
  $('reply-text').value = drafts.get(f.id) ?? '';
  $('reply-text').maxLength = MAX_REPLY;
  $('reply-done').checked = !f.done;
  $('reply-done').parentElement.hidden = f.done;
  $('reply-go').textContent = sender ? 'Send' : 'Open in my mail app';
  const update = () => {
    const text = $('reply-text').value;
    drafts.set(f.id, text);
    const letter = composeReply(f, text.trim() || '…');
    $('reply-subject').textContent = letter.subject;
    $('reply-body').innerHTML = letter.html; // toHtml escapes everything that was typed, and the original is escaped too
    $('reply-go').disabled = !text.trim();
    $('reply-problem').textContent = '';
  };
  $('reply-text').oninput = update;
  update();
  $('reply-go').onclick = async () => {
    const text = $('reply-text').value.trim();
    if (!sender) {
      location.href = replyLink(email, f, text);
      if ($('reply-done').checked) ask('done', { id: f.id }).then(show, (error) => say(error.message, true));
      $('reply').close();
      return;
    }
    $('reply-go').disabled = true;
    try {
      show(await ask('reply', { id: f.id, text, done: $('reply-done').checked }));
      drafts.delete(f.id);
      $('reply').close();
      say(`Sent to ${email}.`);
    } catch (error) {
      $('reply-problem').textContent = error.message;
      $('reply-go').disabled = false;
    }
  };
  $('reply').showModal();
  $('reply-text').focus();
}

/** A reply someone started and closed, kept until it is sent or the page is reloaded */
const drafts = new Map();

const price = (mills) => `$${(mills / 1000).toFixed(3)}`;
const prices = (list) => list.map((p) => `${p.fuel.replace(/_/g, ' ')} ${price(p.mills)}`).join(', ') || 'nothing';
const waitingText = (review) => review.count === 0 ? 'Nothing waiting for review' : `${review.count} waiting for review${review.due ? ', enough for a batch' : ''}`;

/** Photos that testers sent when the app read them wrong, newest first */
function fillPhotos(photos, review) {
  if (photos === null) return;
  $('photos-count').textContent = photos.length === 1 ? '1 photo' : `${photos.length} photos`;
  $('review-count').textContent = `${waitingText(review)}.${review.count > 0 && !review.due ? ' You get an email at 10.' : ''}`;
  $('review').disabled = review.count === 0;
  $('photos').replaceChildren(...(photos.length ? photos.map((p) => make('li', {},
    make('a', { href: `/photos/${p.id}.jpg`, target: '_blank', rel: 'noopener' }, make('img', { src: `/photos/${p.id}.jpg`, alt: `Photo of a ${p.kind}`, loading: 'lazy' })),
    ...(p.reviewed ? [] : [make('span', { className: 'waiting', textContent: 'Not reviewed' })]),
    make('p', { textContent: `Read as a ${p.kind}: ${prices(p.read)}` }),
    ...(p.typed.length ? [make('p', { textContent: `Typed: ${prices(p.typed)}` })] : []),
    make('p', { className: 'quiet', textContent: [when(p.at), p.why, p.error && `error: ${p.error}`, p.device].filter(Boolean).join(' · ') }))) : [none('No photos yet.')]));
}

/** Download the photos waiting for review, which marks them reviewed */
async function downloadForReview(b) {
  b.disabled = true;
  try {
    const res = await fetch('photos/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'No answer. If your login ended, reload the page.');
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'openfumes-photos.zip';
    const link = make('a', { href: URL.createObjectURL(await res.blob()), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    say(`Downloaded ${name}. Hand it to whoever improves the reader.`);
    show(await ask('list'));
  } catch (error) {
    say(error.message, true);
    b.disabled = false;
  }
}
$('review').onclick = () => downloadForReview($('review'));

/** A group on the home view: a heading, a link to the whole list, and rows */
function group(title, tab, linkText, rows) {
  return make('div', { className: 'group' },
    make('div', { className: 'group-head' }, make('h3', { textContent: title }), make('a', { href: `#${tab}`, textContent: linkText })),
    make('ul', { className: 'rows' }, ...rows));
}

const summaryRow = (title, detail, ...controls) => make('li', {},
  make('div', {}, make('strong', { textContent: title }), make('span', { className: 'quiet', textContent: detail })),
  make('div', { className: 'row' }, ...controls));

const more = (n, tab, what) => n > 0 ? [make('li', { className: 'empty' }, make('a', { href: `#${tab}`, textContent: `${n} more ${what}` }))] : [];

const SHOWN = 5;
let last = null;

/** Only what needs a decision, from every section */
function fillHome() {
  if (!last) return;
  const { waiting, approved, feedback, review, photos, message, appUrl, sender, replies, keys } = last;
  const groups = [];
  const keysWaiting = keys?.waiting ?? [];
  if (waiting.length || keysWaiting.length) {
    groups.push(group('Asked to join', 'testers', 'All testers', [
      ...waiting.slice(0, SHOWN).map((p) => personRow(p, ({ email }) => [button('Approve', 'approve', { email }, `${email} can open the app now.`), button('Decline', 'decline', { email }, `${email} was declined.`, true)])),
      ...keysWaiting.slice(0, SHOWN).map((k) => keyRow(k, keyWaiting)),
      ...more(Math.max(0, waiting.length - SHOWN) + Math.max(0, keysWaiting.length - SHOWN), 'testers', 'asked'),
    ]));
  }
  // Without Postmark the page cannot know who was emailed, so this only shows with it.
  const unsent = sender ? approved.filter((p) => !p.emailed) : [];
  if (unsent.length) {
    groups.push(group('Approved, not emailed yet', 'testers', 'All testers', [
      ...unsent.slice(0, SHOWN).map((p) => personRow(p, (person) => [invitation(message, person, appUrl, sender), markEmailed(person)])),
      ...more(unsent.length - SHOWN, 'testers', 'not emailed'),
    ]));
  }
  if (feedback.length) {
    groups.push(group('Feedback', 'feedback', 'All feedback', [...feedback.slice(0, SHOWN).map((f) => feedbackRow(f, true)), ...more(feedback.length - SHOWN, 'feedback', 'waiting')]));
  }
  if (replies) {
    groups.push(group('Nostr', 'nostr', 'All replies', [summaryRow(`${replies} ${replies === 1 ? 'question' : 'questions'} to answer`, 'Drafts to check and post, and ones for you to answer yourself.',
      make('a', { href: '#nostr', textContent: 'Answer them' }))]));
  }
  if (photos !== null && review.count > 0) {
    const b = make('button', { type: 'button', className: review.due ? '' : 'plain', textContent: 'Download for review' });
    b.onclick = () => downloadForReview(b);
    groups.push(group('Photos', 'photos', 'All photos', [summaryRow(waitingText(review), review.due ? 'Time to hand them on.' : 'You get an email at 10.', b)]));
  }
  if (osmWaiting) {
    groups.push(group('OpenStreetMap', 'osm', 'All changes', [summaryRow(`${osmWaiting} ${osmWaiting === 1 ? 'change' : 'changes'} to look at`, 'Drivers agree on these.', make('a', { href: '#osm', textContent: 'Look at them' }))]));
  }
  $('home').replaceChildren(...(groups.length ? groups : [make('div', { className: 'clear' }, make('strong', { textContent: 'Nothing needs you right now.' }), 'New requests, feedback and replies show up here.')]));
}

let osmWaiting = 0;

function health({ emailProblem, copy, version }) {
  const copyOk = Boolean(copy?.at) && !copy?.old;
  const copyText = copy?.at ? `Backup copy ${when(copy.at)}` : 'No backup copy outside the server yet';
  $('health').replaceChildren(
    make('span', { className: copyOk ? '' : 'off', textContent: copyText }),
    make('span', { className: emailProblem ? 'off' : '', textContent: emailProblem ? 'Emails to you are failing' : 'Emails working' }),
  );
  $('copy').textContent = copyText;
  $('mail').textContent = emailProblem ? `Not working. ${emailProblem}` : 'Working';
  $('version').textContent = version;
}

function show(data) {
  const { waiting, approved, declined, feedback, photos = null, review = { count: 0, due: false }, message, emailProblem, appUrl, copy, osm, sender, replies } = data;
  const newest = (list) => [...list].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const open = newest(feedback.filter((f) => !f.done));
  last = { ...data, waiting: newest(waiting), feedback: open, review, photos };

  fillPhotos(photos, review);
  fillFeedback('feedback', open);
  fillFeedback('done', newest(feedback.filter((f) => f.done)));
  $('email-problem').hidden = !emailProblem;
  $('email-problem').textContent = emailProblem ? `You are not getting emails about new requests and feedback. ${emailProblem}` : '';
  fill('waiting', newest(waiting), ({ email }) => [button('Approve', 'approve', { email }, `${email} can open the app now.`), button('Decline', 'decline', { email }, `${email} was declined.`, true)]);
  fillKeys(data.keys ?? null);
  if (data.keys) $('waiting-count').textContent = waiting.length + data.keys.waiting.length;
  showMessage(message, approved.at(-1) ?? waiting[0] ?? { email: 'someone@example.com', area: '', at: null }, appUrl, sender);
  $('how-sent').textContent = sender ? `"Email them" shows the email first, then sends it from ${sender}. Replies go to that address.` : '"Email them" opens this in your own mail app.';
  fill('approved', approved, (person) => [invitation(message, person, appUrl, sender), ...(person.emailed ? [] : [markEmailed(person)]), button('Remove', 'remove', { email: person.email }, `${person.email} was removed.`, true)]);
  const unsent = sender ? approved.filter((p) => !p.emailed).length : 0;
  $('not-emailed').hidden = unsent === 0;
  $('not-emailed').textContent = unsent === 1 ? '1 person you approved has not been emailed yet.' : `${unsent} people you approved have not been emailed yet.`;
  fill('declined', newest(declined), ({ email }) => [button('Approve', 'approve', { email }, `${email} can open the app now.`), button('Back to waiting', 'restore', { email }, `${email} is waiting again.`, true)]);
  $('copy-problem').hidden = !copy?.old;
  health(data);

  tabShown('photos', photos !== null);
  tabShown('nostr', replies !== null && replies !== undefined);
  tabShown('osm', Boolean(osm));
  $('r-settings').hidden = replies === null || replies === undefined;
  count('testers', waiting.length + (data.keys?.waiting.length ?? 0));
  count('feedback', open.length);
  count('photos', review.count);
  count('nostr', replies ?? 0);
  fillHome();
  route();
}

function tabShown(tab, on) {
  document.querySelector(`.tabs a[data-tab="${tab}"]`).hidden = !on;
}

/** The switches inside a section show one list at a time. */
for (const seg of document.querySelectorAll('.seg')) {
  const buttons = [...seg.querySelectorAll('button[data-show]')];
  for (const b of buttons) {
    b.onclick = () => {
      for (const other of buttons) {
        other.setAttribute('aria-selected', String(other === b));
        document.querySelector(`[data-panel="${other.dataset.show}"]`).hidden = other !== b;
      }
    };
  }
}

const started = new Set();
const TABS = ['home', 'testers', 'feedback', 'photos', 'nostr', 'osm', 'settings'];

/** Which section shows comes from the address, so the back button and a bookmark work. */
function route() {
  let tab = location.hash.slice(1);
  const link = document.querySelector(`.tabs a[data-tab="${tab}"]`);
  if (!TABS.includes(tab) || (link?.hidden && last)) tab = 'home';
  for (const section of document.querySelectorAll('main > section[data-tab]')) section.hidden = section.dataset.tab !== tab;
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === tab) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    else a.removeAttribute('aria-current');
  }
  if (tab === 'osm' && last?.osm && !started.has('osm')) {
    started.add('osm');
    startOsm({ onCount: (n) => { osmWaiting = n; count('osm', n); fillHome(); } });
  }
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

// The old addresses of the Nostr and OpenStreetMap pages open their sections here.
if (location.pathname === '/replies') history.replaceState(null, '', '/#nostr');
if (location.pathname === '/osm') history.replaceState(null, '', '/#osm');
route();

$('add').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  try {
    show(await ask('approve', { email }));
    $('email').value = '';
    say(`${email} can open the app now.`);
  } catch (error) {
    say(error.message, true);
  }
};

$('edit').oninput = preview;
$('default').onclick = () => {
  $('subject').value = DEFAULT_MESSAGE.subject;
  $('body').value = DEFAULT_MESSAGE.body;
  preview();
};
$('edit').onsubmit = async (e) => {
  e.preventDefault();
  $('save').disabled = true;
  try {
    const answer = await ask('message', typed());
    // Now the same as what is stored, also where the server tidied it.
    saved = null;
    show(answer);
    say('Saved. "Email them" uses this message from now on.');
  } catch (error) {
    say(error.message, true);
    preview();
  }
};

ask('list').then((data) => {
  show(data);
  if (data.replies !== null && data.replies !== undefined) startReplies({ onCount: (n) => count('nostr', n) });
}, (error) => {
  $('health').textContent = '';
  say(error.message, true);
});
