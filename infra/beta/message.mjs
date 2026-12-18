// The email to people who were approved, and how its variables are filled in. The admin page and its server share this.

export const DEFAULT_MESSAGE = {
  subject: 'Your OpenFumes beta access',
  body: 'Hi,\n\nYou can try OpenFumes now. Open this link on your phone, in the browser you will use: {app}\n\nThe link is yours. It lets the app in on that phone, so there is nothing to sign in to.\n\nThanks for testing. Tell me what works and what does not.',
};
export const MAX_SUBJECT = 150;
export const MAX_BODY = 3000;

/** What each variable stands for. `person` is { email, area, at, invite }, where only the first is always known. */
const VARIABLES = {
  email: (person) => person.email,
  area: (person) => person.area,
  asked: (person) => (person.at ? new Date(person.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : ''),
  /** Their own invitation link, which lets the app in, where there is one */
  app: (person, appUrl) => person.invite || appUrl,
};
const VARIABLE = /\{([^{}|\n]*)(?:\|([^{}\n]*))?\}/g;

/** Fill in `{area}`, or `{area|your area}` with words for when it is not known. Anything unknown stays as it is. */
export function fillIn(text, person, appUrl) {
  return text.replace(VARIABLE, (whole, name, otherwise = '') => {
    const key = name.trim();
    return Object.hasOwn(VARIABLES, key) ? VARIABLES[key](person, appUrl) || otherwise : whole;
  });
}

/** What is wrong with a message, or null. */
export function problemIn({ subject, body } = {}) {
  if (typeof subject !== 'string' || typeof body !== 'string') return 'A message needs a subject and a text';
  if (!subject.trim() || /[\r\n]/.test(subject) || subject.length > MAX_SUBJECT) return `The subject must be one line of at most ${MAX_SUBJECT} characters`;
  if (!body.trim() || body.length > MAX_BODY) return `The text must have at most ${MAX_BODY} characters, and some`;
  const unknown = [...`${subject}\n${body}`.matchAll(VARIABLE)].find(([, name]) => !Object.hasOwn(VARIABLES, name.trim()));
  return unknown ? `There is no variable ${unknown[0]}. Use ${Object.keys(VARIABLES).map((v) => `{${v}}`).join(', ')}` : null;
}

/** A link that opens the message in a mail app, ready to send, as plain text: a mail link cannot carry formatting. */
export function mailLink({ subject, body }, person, appUrl) {
  const fill = (text) => encodeURIComponent(toText(fillIn(text, person, appUrl)).replace(/\r?\n/g, '\r\n'));
  return `mailto:${encodeURIComponent(person.email)}?subject=${fill(subject)}&body=${fill(body)}`;
}

// The message is written in a small part of Markdown: **bold**, *slanted*, [words](https://link), bare links, lines
// that start with "- " or "1. " for lists, "# " for a heading, and an empty line between paragraphs. Everything else is
// shown as it was typed, so nothing a person writes can become HTML of its own.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;
const BULLET = /^\s*[-*]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;
const HEADING = /^(#{1,3})\s+/;

function emphasis(text) {
  return escape(text)
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g, '$1<em>$2</em>');
}

function inline(text) {
  let html = '';
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    html += emphasis(text.slice(at, m.index));
    const url = m[2] ?? m[3];
    html += `<a href="${escape(url)}">${m[1] ? emphasis(m[1]) : escape(url)}</a>`;
    at = m.index + m[0].length;
  }
  return html + emphasis(text.slice(at));
}

const blocks = (text) => text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.replace(/^\n+|\n+$/g, '')).filter((b) => b.trim());

/** The message as HTML, for the email and the preview. */
export function toHtml(text) {
  return blocks(text).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => BULLET.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(BULLET, ''))}</li>`).join('')}</ul>`;
    if (lines.every((l) => NUMBER.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(NUMBER, ''))}</li>`).join('')}</ol>`;
    const heading = lines.length === 1 && HEADING.exec(lines[0]);
    if (heading) return `<h${heading[1].length + 1}>${inline(lines[0].slice(heading[0].length))}</h${heading[1].length + 1}>`;
    return `<p>${lines.map(inline).join('<br>\n')}</p>`;
  }).join('\n');
}

/** The message as plain text, for mail apps that do not show HTML: the marks are taken out, links are written out. */
export function toText(text) {
  return blocks(text).map((block) => block.split('\n').map((line) => line
    .replace(HEADING, '')
    .replace(LINK, (whole, words, url) => (words ? (words === url ? url : `${words} (${url})`) : whole))
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '$1')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g, '$1$2')).join('\n')).join('\n\n');
}

/** The whole email for one person: subject, HTML and plain text. */
export function compose({ subject, body }, person, appUrl) {
  const filled = fillIn(body, person, appUrl);
  return { subject: fillIn(subject, person, appUrl), html: toHtml(filled), text: toText(filled) };
}

export const MAX_REPLY = 5000;
export const REPLY_SUBJECT = 'Re: your OpenFumes feedback';
/** An address a reply can go to. The same test the page uses for testers, so nothing typed can add a recipient. */
export const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;
const NPUB = /\bnpub1[02-9ac-hj-np-z]{58}\b/;

/** How someone who left feedback can be answered: by email, on Nostr, or not at all. */
export function reachBy(contact) {
  const typed = String(contact ?? '').trim().replace(/^mailto:/i, '');
  if (EMAIL.test(typed)) return { email: typed };
  const npub = NPUB.exec(typed);
  return npub ? { npub: npub[0] } : null;
}

const quote = (text) => text.replace(/\r\n?/g, '\n').split('\n').map((line) => `> ${line}`).join('\n');

/** A reply to one piece of feedback, with what they wrote quoted under it. The reply may use the same formatting as the invitation. */
export function composeReply(feedback, reply) {
  const wrote = `On ${String(feedback.at).slice(0, 10)} you wrote:`;
  const original = escapeLines(feedback.message);
  return {
    subject: REPLY_SUBJECT,
    html: `${toHtml(reply)}\n<p style="color:#666">${wrote}</p>\n<blockquote style="margin:0;padding-left:0.75rem;border-left:3px solid #ccc;color:#444">${original}</blockquote>`,
    text: `${toText(reply)}\n\n${wrote}\n${quote(feedback.message)}`,
  };
}

const escapeLines = (text) => text.replace(/\r\n?/g, '\n').split('\n').map(escape).join('<br>\n');

/** The reply as a mailto link, for when there is no Postmark token and the owner sends it from their own mail app. */
export function replyLink(email, feedback, reply) {
  const { subject, text } = composeReply(feedback, reply);
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.replace(/\n/g, '\r\n'))}`;
}
