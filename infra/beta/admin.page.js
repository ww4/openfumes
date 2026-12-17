import { compose, composeReply, DEFAULT_MESSAGE, fillIn, mailLink, MAX_REPLY, problemIn, reachBy, replyLink, toHtml } from './message.mjs';

const $ = (id) => document.getElementById(id);
const say = (text, bad = false) => {
  $('message').textContent = text;
  $('message').hidden = !text;
  $('message').className = bad ? 'bad' : '';
};

const when = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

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
  const b = document.createElement('button');
  b.textContent = label;
  if (quiet) b.className = 'plain';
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
  if (!sender) {
    const a = document.createElement('a');
    a.href = mailLink(message, person, appUrl);
    a.textContent = 'Email them';
    return a;
  }
  const b = document.createElement('button');
  b.textContent = person.emailed ? 'Email again' : 'Email them';
  if (person.emailed) b.className = 'plain';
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

function fill(id, people, controls) {
  $(`${id}-count`).textContent = people.length;
  $(id).replaceChildren(...people.map((person) => {
    const li = document.createElement('li');
    const who = document.createElement('div');
    const name = document.createElement('strong');
    const more = document.createElement('span');
    name.textContent = person.email;
    more.textContent = [person.area, person.at && `asked ${when(person.at)}`, person.emailed && `emailed ${when(person.emailed)}`].filter(Boolean).join(', ');
    more.className = 'quiet';
    who.append(name, more);
    const act = document.createElement('div');
    act.className = 'row';
    act.append(...controls(person));
    li.append(who, act);
    return li;
  }));
  if (people.length === 0) $(id).append(Object.assign(document.createElement('li'), { textContent: 'Nobody', className: 'quiet' }));
}

function fillFeedback(id, list) {
  $(`${id}-count`).textContent = list.length;
  $(id).replaceChildren(...list.map((f) => {
    const li = document.createElement('li');
    const what = document.createElement('div');
    const message = document.createElement('p');
    const more = document.createElement('span');
    message.textContent = f.message;
    message.className = 'feedback';
    more.className = 'quiet';
    more.textContent = [f.contact, when(f.at), f.device].filter(Boolean).join(' · ');
    what.append(message, more, ...(f.answers ?? []).map(answered));
    const act = document.createElement('div');
    act.className = 'row';
    act.append(...answerControl(f), f.done ? button('Not done', 'reopen', { id: f.id }, '', true) : button('Done', 'done', { id: f.id }, 'Moved to Done.', true));
    li.append(what, act);
    return li;
  }));
  if (list.length === 0) $(id).append(Object.assign(document.createElement('li'), { textContent: 'None', className: 'quiet' }));
}

/** What was written back, under the feedback it answers */
function answered(a) {
  const box = Object.assign(document.createElement('div'), { className: 'answer' });
  const head = Object.assign(document.createElement('span'), { className: 'quiet', textContent: `You replied ${when(a.at)} to ${a.to}` });
  const text = Object.assign(document.createElement('p'), { className: 'feedback', textContent: a.text });
  box.append(head, text);
  return box;
}

/** How to answer: an email from the page, the owner's own mail app without Postmark, or their Nostr profile. Nothing when they left no way. */
function answerControl(f) {
  const reach = reachBy(f.contact);
  if (reach?.npub) {
    return [Object.assign(document.createElement('a'), { href: `https://njump.me/${reach.npub}`, target: '_blank', rel: 'noopener', textContent: 'Reply on Nostr' })];
  }
  if (!reach?.email) return [];
  const b = document.createElement('button');
  b.textContent = f.answers?.length ? 'Reply again' : 'Reply';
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

/** Photos that testers sent when the app read them wrong, newest first */
function fillPhotos(photos, review) {
  $('photos-section').hidden = photos === null;
  if (photos === null) return;
  $('photos-count').textContent = photos.length;
  $('review-count').textContent = review.count === 0 ? 'None waiting for review.' : `${review.count} waiting for review${review.due ? ', enough for a batch' : `. You get an email at 10`}.`;
  $('review').disabled = review.count === 0;
  $('photos').replaceChildren(...photos.map((p) => {
    const li = document.createElement('li');
    const link = Object.assign(document.createElement('a'), { href: `/photos/${p.id}.jpg`, target: '_blank', rel: 'noopener' });
    link.append(Object.assign(document.createElement('img'), { src: `/photos/${p.id}.jpg`, alt: `Photo of a ${p.kind}`, loading: 'lazy' }));
    const what = document.createElement('div');
    const read = Object.assign(document.createElement('p'), { textContent: `Read as a ${p.kind}: ${prices(p.read)}` });
    const typed = Object.assign(document.createElement('p'), { textContent: `Typed: ${prices(p.typed)}` });
    const more = Object.assign(document.createElement('span'), { className: 'quiet', textContent: [when(p.at), p.why, p.reviewed ? 'reviewed' : 'waiting for review', p.device].filter(Boolean).join(' · ') });
    what.append(read, ...(p.typed.length ? [typed] : []), more);
    li.className = 'photo';
    li.append(link, what);
    return li;
  }));
  if (photos.length === 0) $('photos').append(Object.assign(document.createElement('li'), { textContent: 'None', className: 'quiet' }));
}

/** Download the photos waiting for review, which marks them reviewed */
$('review').onclick = async () => {
  $('review').disabled = true;
  try {
    const res = await fetch('photos/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'No answer. If your login ended, reload the page.');
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'openfumes-photos.zip';
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    say(`Downloaded ${name}. Hand it to whoever improves the reader.`);
    show(await ask('list'));
  } catch (error) {
    say(error.message, true);
    $('review').disabled = false;
  }
};

function show({ waiting, approved, declined, feedback, photos = null, review = { count: 0, due: false }, message, emailProblem, appUrl, version, copy, osm, sender, replies }) {
  fillPhotos(photos, review);
  const newest = (list) => [...list].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  fillFeedback('feedback', newest(feedback.filter((f) => !f.done)));
  fillFeedback('done', newest(feedback.filter((f) => f.done)));
  $('email-problem').hidden = !emailProblem;
  $('email-problem').textContent = emailProblem ? `You are not getting emails about new requests and feedback. ${emailProblem}` : '';
  fill('waiting', newest(waiting), ({ email }) => [button('Approve', 'approve', { email }, `${email} can open the app now.`), button('Decline', 'decline', { email }, `${email} was declined.`, true)]);
  showMessage(message, approved.at(-1) ?? waiting[0] ?? { email: 'someone@example.com', area: '', at: null }, appUrl, sender);
  $('how-sent').textContent = sender ? `"Email them" shows the email first, then sends it from ${sender}. Replies go to that address.` : '"Email them" opens this in your own mail app.';
  fill('approved', approved, (person) => [invitation(message, person, appUrl, sender), button('Remove', 'remove', { email: person.email }, `${person.email} was removed.`, true)]);
  fill('declined', newest(declined), ({ email }) => [button('Approve', 'approve', { email }, `${email} can open the app now.`), button('Back to waiting', 'restore', { email }, `${email} is waiting again.`, true)]);
  $('copy').textContent = copy?.at ? `Last backup copy ${when(copy.at)}` : 'No backup copy outside the server yet';
  $('copy-problem').hidden = !copy?.old;
  $('version').textContent = version;
  $('osm').hidden = !osm;
  $('replies').hidden = replies === null || replies === undefined;
  $('replies-count').textContent = replies ? `${replies} to answer` : '';
}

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

ask('list').then(show, (error) => say(error.message, true));
