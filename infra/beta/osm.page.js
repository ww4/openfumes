// The OpenStreetMap section of the admin page: changes drivers agree on, sent only once a person ticks them.
import { $, make, say } from './shell.js';

async function ask(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data) throw new Error(data?.error ?? 'No answer. If your login ended, reload the page.');
  return data;
}

const onMap = (id) => `https://www.openstreetmap.org/${id.split(' ')[0].slice('osm:'.length)}`;
/** The editor at a place, with aerial photos to check a new truck stop against */
const toEdit = (lat, lon) => `https://www.openstreetmap.org/edit?editor=id#map=19/${lat}/${lon}`;
const link = (href, text) => make('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });
const day = (seconds) => new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const none = () => make('li', { className: 'empty', textContent: 'None' });
const chosen = () => [...document.querySelectorAll('#o-changes input:checked')].map((box) => box.value);
let max = 0;
let onCount = () => {};

function count() {
  const n = chosen().length;
  $('o-send').disabled = n === 0 || n > max;
  $('o-decline').disabled = n === 0;
  $('o-send').textContent = n > max ? `At most ${max} at once` : n === 0 ? 'Send' : `Send ${n} to OpenStreetMap`;
}

function show(data) {
  max = data.max;
  $('o-ready').hidden = false;
  for (const id of ['changes', 'sent', 'declined', 'overruled']) $(`o-${id}-count`).textContent = data[id].length;
  const newStops = data.newStops ?? [];
  onCount(data.changes.length + newStops.length);
  $('o-changes-count').textContent = data.changes.length + newStops.length;
  $('o-new').replaceChildren(...newStops.map((n) => make('li', {},
    make('div', {},
      make('strong', { textContent: n.station }),
      make('span', { className: 'badge', textContent: 'New object, needs imagery check' }),
      make('span', { className: 'quiet', textContent: [n.chain && `${n.chain} list`, n.address, `${n.people} drivers confirmed`].filter(Boolean).join(' · ') })),
    make('div', { className: 'row' },
      link(toEdit(n.lat, n.lon), 'Aerial photos'),
      ...(n.url ? [link(n.url, 'Store page')] : []),
      make('button', { type: 'button', className: 'plain', textContent: 'Added it', onclick: () => act('osm/added', [n.id], () => 'Marked as added. The nightly update will bring it in from OpenStreetMap.') }),
      make('button', { type: 'button', className: 'plain', textContent: 'Do not add', onclick: () => act('osm/decline', [n.id], () => 'It will not be offered again.') })))));
  if (newStops.length === 0) $('o-new').append(none());
  $('o-changes').replaceChildren(...data.changes.map((c) => make('li', {},
    make('label', { className: 'change' },
      make('input', { type: 'checkbox', value: c.id, onchange: count }),
      make('span', {},
        make('strong', { textContent: c.station }),
        make('span', {}, make('code', { textContent: `${c.tag} = ${c.value}` }), c.now === null ? ' is new' : make('span', {}, ' instead of ', make('code', { textContent: c.now }))),
        make('span', { className: 'quiet', textContent: `${c.people} drivers agree` }))),
    link(onMap(c.id), 'See it on the map'))));
  $('o-sent').replaceChildren(...data.sent.map((h) => make('li', {}, make('div', {}, make('strong', { textContent: h.station ?? '' }), make('code', { textContent: h.outcome === 'added' ? 'new truck stop, added by hand' : h.id.slice(h.id.indexOf(' ') + 1) })), h.changeset ? link(`https://www.openstreetmap.org/changeset/${h.changeset}`, `Changeset ${h.changeset}`) : make('span'))));
  $('o-declined').replaceChildren(...data.declined.map((h) => make('li', {}, make('div', {}, make('code', { textContent: h.id.startsWith('atp:') ? `new truck stop ${h.id.split(' ')[0]}` : h.id.slice(h.id.indexOf(' ') + 1) }), h.id.startsWith('atp:') ? make('span') : link(onMap(h.id), 'See it on the map')),
    make('button', { type: 'button', className: 'plain', textContent: 'Offer it again', onclick: () => act('osm/reopen', [h.id], () => 'It is in the list again.') }))));
  $('o-overruled').replaceChildren(...data.overruled.map((o) => make('li', {},
    make('div', {}, make('strong', { textContent: o.facility }),
      make('span', { className: 'quiet', textContent: ` Drivers: ${o.drivers ? 'yes' : 'no'} on ${day(o.driversAt)}. OpenStreetMap: ${o.osm === null ? 'not said' : o.osm ? 'yes' : 'no'} since ${day(o.osmAt)}.` })),
    link(`${onMap(o.stationId)}/history`, 'History'))));
  for (const id of ['changes', 'sent', 'declined', 'overruled']) if (data[id].length === 0) $(`o-${id}`).append(none());
  count();
}

async function act(path, ids, done) {
  for (const button of document.querySelectorAll('#tab-osm button')) button.disabled = true;
  say('Working…');
  try {
    const data = await ask(path, { ids });
    show(data);
    say(done(data));
  } catch (error) {
    say(error.message, true);
    await ask('osm/list').then(show, () => {});
  } finally {
    for (const button of document.querySelectorAll('#tab-osm .seg button')) button.disabled = false;
    count();
  }
}

/** Asks OpenStreetMap what it has now, so it runs only when the section is opened. */
export function startOsm(options = {}) {
  onCount = options.onCount ?? onCount;
  $('o-send').onclick = () => {
    const ids = chosen();
    if (confirm(`Send ${ids.length} ${ids.length === 1 ? 'change' : 'changes'} to OpenStreetMap?`)) void act('osm/send', ids, () => `Sent ${ids.length}. Thank you.`);
  };
  $('o-decline').onclick = () => void act('osm/decline', chosen(), () => 'They will not be offered again.');
  say('Asking OpenStreetMap what it has now…');
  ask('osm/list').then((data) => { show(data); say(''); }, (error) => say(error.message, true));
}
