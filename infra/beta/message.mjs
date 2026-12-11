// The email to people who were approved, and how its variables are filled in. The admin page and its server share this.

export const DEFAULT_MESSAGE = {
  subject: 'Your OpenFumes beta access',
  body: 'Hi,\n\nYou can try OpenFumes now: {app}\n\nSign in with {email}. You will get a code by email.\n\nThanks for testing. Tell me what works and what does not.',
};
export const MAX_SUBJECT = 150;
export const MAX_BODY = 3000;

/** What each variable stands for. `person` is { email, area, at }, where only the first is always known. */
const VARIABLES = {
  email: (person) => person.email,
  area: (person) => person.area,
  asked: (person) => (person.at ? new Date(person.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : ''),
  app: (_person, appUrl) => appUrl,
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

/** A link that opens the message in a mail app, ready to send. */
export function mailLink({ subject, body }, person, appUrl) {
  const fill = (text) => encodeURIComponent(fillIn(text, person, appUrl).replace(/\r?\n/g, '\r\n'));
  return `mailto:${encodeURIComponent(person.email)}?subject=${fill(subject)}&body=${fill(body)}`;
}
