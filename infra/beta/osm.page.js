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

async function ask(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data) throw new Error(data?.error ?? 'No answer. If your login ended, reload the page.');
  return data;
}

const onMap = (id) => `https://www.openstreetmap.org/${id.split(' ')[0].slice('osm:'.length)}`;
const link = (href, text) => make('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });
const day = (seconds) => new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const none = () => make('li', { className: 'quiet', textContent: 'None' });
const chosen = () => [...document.querySelectorAll('#changes input:checked')].map((box) => box.value);
let max = 0;

function count() {
  const n = chosen().length;
  $('send').disabled = n === 0 || n > max;
  $('decline').disabled = n === 0;
  $('send').textContent = n > max ? `At most ${max} at once` : n === 0 ? 'Send' : `Send ${n} to OpenStreetMap`;
}

function show(data) {
  max = data.max;
  $('ready').hidden = false;
  for (const id of ['changes', 'sent', 'declined', 'overruled']) $(`${id}-count`).textContent = data[id].length;
  $('changes').replaceChildren(...data.changes.map((c) => make('li', {},
    make('label', { className: 'change' },
      make('input', { type: 'checkbox', value: c.id, onchange: count }),
      make('span', {},
        make('strong', { textContent: c.station }),
        make('span', {}, make('code', { textContent: `${c.tag} = ${c.value}` }), c.now === null ? ' is new' : make('span', {}, ' instead of ', make('code', { textContent: c.now }))),
        make('span', { className: 'quiet', textContent: `${c.people} drivers agree` }))),
    link(onMap(c.id), 'See it on the map'))));
  $('sent').replaceChildren(...data.sent.map((h) => make('li', {}, make('div', {}, make('strong', { textContent: h.station ?? '' }), make('code', { textContent: h.id.slice(h.id.indexOf(' ') + 1) })), link(`https://www.openstreetmap.org/changeset/${h.changeset}`, `Changeset ${h.changeset}`))));
  $('declined').replaceChildren(...data.declined.map((h) => make('li', {}, make('div', {}, make('code', { textContent: h.id.slice(h.id.indexOf(' ') + 1) }), link(onMap(h.id), 'See it on the map')),
    make('button', { className: 'plain', textContent: 'Offer it again', onclick: () => act('osm/reopen', [h.id], () => 'It is in the list again.') }))));
  $('overruled').replaceChildren(...data.overruled.map((o) => make('li', {},
    make('div', {}, make('strong', { textContent: o.facility }),
      make('span', { className: 'quiet', textContent: ` Drivers: ${o.drivers ? 'yes' : 'no'} on ${day(o.driversAt)}. OpenStreetMap: ${o.osm === null ? 'not said' : o.osm ? 'yes' : 'no'} since ${day(o.osmAt)}.` })),
    link(`${onMap(o.stationId)}/history`, 'History'))));
  for (const id of ['changes', 'sent', 'declined', 'overruled']) if (data[id].length === 0) $(id).append(none());
  count();
}

async function act(path, ids, done) {
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  say('Working…');
  try {
    const data = await ask(path, { ids });
    show(data);
    say(done(data));
  } catch (error) {
    say(error.message, true);
    await ask('osm/list').then(show, () => {});
  }
}

$('send').onclick = () => {
  const ids = chosen();
  if (confirm(`Send ${ids.length} ${ids.length === 1 ? 'change' : 'changes'} to OpenStreetMap?`)) void act('osm/send', ids, () => `Sent ${ids.length}. Thank you.`);
};
$('decline').onclick = () => void act('osm/decline', chosen(), () => 'They will not be offered again.');

ask('osm/list').then((data) => { show(data); say(''); }, (error) => say(error.message, true));
