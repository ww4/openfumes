const $ = (id) => document.getElementById(id);
const say = (text, bad = false) => {
  $('message').textContent = text;
  $('message').hidden = !text;
  $('message').className = bad ? 'bad' : '';
};

async function ask(path, email) {
  let res;
  try {
    res = await fetch(path, email === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  } catch {
    throw new Error('No answer. If your login ended, reload the page.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? 'No answer. If your login ended, reload the page.');
  return data;
}

function button(label, path, email, done, quiet = false) {
  const b = document.createElement('button');
  b.textContent = label;
  if (quiet) b.className = 'plain';
  b.onclick = async () => {
    if (path === 'remove' && !confirm(`Remove ${email}?`)) return;
    b.disabled = true;
    try {
      show(await ask(path, email));
      say(done);
    } catch (error) {
      say(error.message, true);
      b.disabled = false;
    }
  };
  return b;
}

function invitation(email, appUrl) {
  const a = document.createElement('a');
  const body = `Hi,\n\nYou can try OpenFumes now: ${appUrl}\n\nSign in with this email address. You will get a code by email.\n\nThanks for testing. Tell me what works and what does not.`;
  a.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Your OpenFumes beta access')}&body=${encodeURIComponent(body)}`;
  a.textContent = 'Email them';
  return a;
}

function fill(id, people, controls) {
  $(`${id}-count`).textContent = people.length;
  $(id).replaceChildren(...people.map((person) => {
    const li = document.createElement('li');
    const who = document.createElement('div');
    const name = document.createElement('strong');
    const more = document.createElement('span');
    name.textContent = person.email;
    more.textContent = [person.area, person.at && `asked ${new Date(person.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`].filter(Boolean).join(', ');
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

function show({ waiting, approved, declined, appUrl, version }) {
  const newest = (list) => [...list].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  fill('waiting', newest(waiting), ({ email }) => [button('Approve', 'approve', email, `${email} can open the app now.`), button('Decline', 'decline', email, `${email} was declined.`, true)]);
  fill('approved', approved, ({ email }) => [invitation(email, appUrl), button('Remove', 'remove', email, `${email} was removed.`, true)]);
  fill('declined', newest(declined), ({ email }) => [button('Approve', 'approve', email, `${email} can open the app now.`), button('Back to waiting', 'restore', email, `${email} is waiting again.`, true)]);
  $('version').textContent = version;
}

$('add').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  try {
    show(await ask('approve', email));
    $('email').value = '';
    say(`${email} can open the app now.`);
  } catch (error) {
    say(error.message, true);
  }
};

ask('list').then(show, (error) => say(error.message, true));
