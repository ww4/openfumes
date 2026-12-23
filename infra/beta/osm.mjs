// Puts what drivers agree on into OpenStreetMap, after a person has looked at each change. docs/osm.md
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const TIMEOUT_MS = 30_000;
/** OpenStreetMap wants changes that are far apart in separate changesets. In degrees. */
const CELL = 2;
/** More than anyone can look at with care in one go */
export const MAX_BATCH = 50;

const YES = new Set(['yes', 'designated', 'only', 'customers', 'customer', 'permissive', 'separate']);
const says = (value) => (value === undefined ? null : value === 'no' ? false : YES.has(value) ? true : null);
const yesNo = (tag, ...others) => ({
  tag, value: (has) => (has ? 'yes' : 'no'),
  is: (tags, has) => [tag, ...others].some((t) => says(tags[t]) === has),
});

/** How each facility is written. Without a tag that fits, or a way to write "no", it stays out of OpenStreetMap. */
const TAGS = {
  trucks: yesNo('hgv'),
  diesel: yesNo('fuel:diesel'),
  def: yesNo('fuel:adblue', 'fuel:DEF', 'fuel:def'),
  regular: yesNo('fuel:octane_87', 'fuel:regular', 'fuel:gasoline_87'),
  midgrade: yesNo('fuel:octane_89', 'fuel:midgrade', 'fuel:plus', 'fuel:gasoline_89'),
  // Premium is 91, 92 or 93 octane depending on the region, so it is not written.
  // The most used of the keys for it, also in the US.
  taxfree_diesel: yesNo('fuel:taxfree_diesel', 'fuel:off-road_diesel', 'fuel:offroad_diesel', 'fuel:dyed_diesel', 'fuel:red_diesel'),
  ethanol_free: yesNo('fuel:ethanol_free', 'fuel:ethanol-free', 'fuel:e0', 'fuel:no-ethanol'),
  e85: yesNo('fuel:e85'),
  unl88: yesNo('fuel:e15', 'fuel:octane_88', 'fuel:e15_octane_88'),
  kerosene: yesNo('fuel:kerosene'),
  // Not fuel:lpg, which is autogas at the pump
  propane: yesNo('fuel:propane'),
  open24: { tag: 'opening_hours', value: (has) => (has ? '24/7' : null), is: (tags) => tags.opening_hours === '24/7' },
  store: { tag: 'shop', value: (has) => (has ? 'convenience' : null), is: (tags) => tags.shop !== undefined && tags.shop !== 'no' },
  toilets: yesNo('toilets'),
  showers: yesNo('shower'),
  air: yesNo('compressed_air'),
  carWash: yesNo('car_wash'),
  atm: yesNo('atm'),
  cards: yesNo('payment:credit_cards', 'payment:cards', 'payment:debit_cards'),
  cash: yesNo('payment:cash'),
  selfService: yesNo('self_service'),
};

export class OsmError extends Error {}

/**
 * Only the American community was told of these changes (docs/osm-notice.md), so nothing from another country is offered or
 * sent. The scorer leaves those out by itself, and this makes sure.
 */
const inUs = (entry) => (entry.country ?? 'US') === 'US';

/**
 * The changes to offer: what at least two people agree on who also agreed that OpenStreetMap gets it, and for a name,
 * that at least one of them saw on the sign. `elements` has each station as it is in OpenStreetMap now.
 */
export function propose({ names, facilities, elements, decided }) {
  const changes = [];
  const add = (entry, tag, value, people) => {
    const element = elements.get(entry.stationId);
    if (!element || value === null) return;
    const id = `${entry.stationId} ${tag}=${value}`;
    if (decided.has(id)) return;
    const { lat, lon } = entry;
    changes.push({ id, stationId: entry.stationId, station: element.tags.name ?? element.tags.brand ?? 'Gas station', lat, lon, tag, value, now: element.tags[tag] ?? null, people });
  };
  for (const n of names.filter(inUs)) {
    const tags = elements.get(n.stationId)?.tags;
    if (n.forOsm >= 2 && n.seen >= 1 && tags && !tags.name && !tags.brand) add(n, 'name', n.name, n.forOsm);
  }
  for (const f of facilities.filter(inUs)) {
    const rule = TAGS[f.facility];
    const tags = elements.get(f.stationId)?.tags;
    if (f.forOsm >= 2 && rule && tags && !rule.is(tags, f.has)) add(f, rule.tag, rule.value(f.has), f.forOsm);
  }
  return changes;
}

/**
 * Truck stops that only a chain's store list had, and that drivers then confirmed. These are new objects in
 * OpenStreetMap, which the project's notice does not cover, so they are never sent from here: a person checks each one on
 * aerial photos and adds it by hand, then marks it as added. docs/osm.md
 */
export function proposeNew({ facilities, decided }) {
  return facilities
    .filter((f) => inUs(f) && f.stationId.startsWith('atp:') && f.facility === 'trucks' && f.has === true && f.forOsm >= 2)
    .map(({ stationId, name, chain, address, url, lat, lon, forOsm }) => ({ id: `${stationId} new`, stationId, station: name ?? 'Truck stop', chain: chain ?? null, address: address ?? null, url: url ?? null, lat, lon, people: forOsm }))
    .filter((n) => !decided.has(n.id));
}

const escape = (text) => String(text).replace(/[&<>"'\n\r\t]/g, (c) => `&#${c.charCodeAt(0)};`);
const tagXml = (tags) => Object.entries(tags).map(([k, v]) => `<tag k="${escape(k)}" v="${escape(v)}"/>`).join('');

/** The osmChange document for some elements. Each is sent whole, because OpenStreetMap replaces it as a whole. */
export function changeXml(changeset, elements) {
  const one = (e) => {
    const place = e.type === 'node' ? ` lat="${e.lat}" lon="${e.lon}"` : '';
    const inside = e.type === 'way' ? e.nodes.map((ref) => `<nd ref="${ref}"/>`).join('')
      : e.type === 'relation' ? e.members.map((m) => `<member type="${m.type}" ref="${m.ref}" role="${escape(m.role)}"/>`).join('') : '';
    return `<${e.type} id="${e.id}" version="${e.version}" changeset="${changeset}"${place}>${inside}${tagXml(e.tags)}</${e.type}>`;
  };
  return `<osmChange version="0.6" generator="OpenFumes"><modify>${elements.map(one).join('')}</modify></osmChange>`;
}

/** Changes near each other go into one changeset. */
export function byArea(changes) {
  const areas = new Map();
  for (const change of changes) {
    const key = `${Math.floor(change.lat / CELL)} ${Math.floor(change.lon / CELL)}`;
    areas.set(key, [...(areas.get(key) ?? []), change]);
  }
  return [...areas.values()];
}

export function makeOsm({ token, scorer, file, about, api = 'https://api.openstreetmap.org', fetch = globalThis.fetch }) {
  async function ask(url, what, init = {}) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
    if (!res) throw new OsmError(`${what} did not answer`);
    const text = await res.text();
    if (!res.ok) throw Object.assign(new OsmError(`${what} said: ${text.slice(0, 300) || res.status}`), { status: res.status });
    return text;
  }
  const osm = (path, init = {}) => ask(`${api}/api/0.6/${path}`, 'OpenStreetMap', {
    ...init, headers: { 'user-agent': `OpenFumes (${about})`, ...(init.method && { authorization: `Bearer ${token}`, 'content-type': 'text/xml' }) },
  });

  const history = () => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; /* a blank or half-written line */ }
  });
  const record = (entries) => appendFileSync(file, entries.map((e) => `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`).join(''), { mode: 0o600, flush: true });
  /** What was decided on, by change. The newest word counts, so that something declined can be offered again. */
  function decided() {
    const last = new Map(history().map((h) => [h.id, h]));
    return new Map([...last].filter(([, h]) => h.outcome !== 'reopened'));
  }

  /** Stations as they are in OpenStreetMap now, without those that are gone. */
  async function load(ids) {
    const found = new Map();
    for (const type of ['node', 'way', 'relation']) {
      const own = [...new Set(ids)].filter((id) => id.startsWith(`osm:${type}/`)).map((id) => id.split('/')[1]);
      for (let i = 0; i < own.length; i += 100) {
        const { elements } = JSON.parse(await osm(`${type}s.json?${type}s=${own.slice(i, i + 100).join(',')}`));
        for (const e of elements) if (e.visible !== false) found.set(`osm:${type}/${e.id}`, { ...e, tags: e.tags ?? {} });
      }
    }
    return found;
  }

  async function offers() {
    const [names, facilities] = await Promise.all(['station-names', 'station-facilities'].map(async (path) => JSON.parse(await ask(`${scorer}/v1/${path}`, 'The scorer'))));
    const ready = [...names, ...facilities].filter((x) => x.forOsm >= 2);
    const elements = await load(ready.map((x) => x.stationId));
    const done = decided();
    return { changes: propose({ names, facilities, elements, decided: done }), newStops: proposeNew({ facilities, decided: done }), elements };
  }

  let last = Promise.resolve();
  return {
    async overview() {
      const [{ changes, newStops }, overruled] = await Promise.all([offers(), ask(`${scorer}/v1/station-overruled`, 'The scorer').then(JSON.parse)]);
      const done = [...decided().values()].reverse();
      return {
        changes, newStops, max: MAX_BATCH,
        sent: done.filter((h) => h.outcome === 'sent' || h.outcome === 'added').slice(0, 100),
        declined: done.filter((h) => h.outcome === 'declined').slice(0, 100),
        overruled: overruled.filter(inUs).slice(0, 100),
      };
    },

    /** Remember not to offer these, or to offer them again. */
    decide(ids, outcome, by) {
      record(ids.map((id) => ({ id, outcome, by })));
    },

    /**
     * Send changes that a person has looked at. They are worked out again first, so nothing is sent that was changed in
     * OpenStreetMap or taken back by drivers in the meantime. Returns how many were sent. One batch at a time.
     */
    send(ids, by) {
      const run = last.then(async () => {
        const { changes, elements } = await offers();
        const wanted = changes.filter((c) => ids.includes(c.id));
        if (wanted.length !== ids.length) throw new OsmError('Some of these changed in the meantime. Look at the list again');
        let sent = 0;
        for (const area of byArea(wanted)) {
          const edited = new Map();
          for (const { stationId, tag, value } of area) {
            const element = edited.get(stationId) ?? structuredClone(elements.get(stationId));
            element.tags[tag] = value;
            edited.set(stationId, element);
          }
          const tags = { comment: `Add what drivers saw at ${edited.size === 1 ? 'a gas station' : `${edited.size} gas stations`} #openfumes`, created_by: 'OpenFumes', source: 'survey', hashtags: '#openfumes', url: about };
          const changeset = (await osm('changeset/create', { method: 'PUT', body: `<osm><changeset>${tagXml(tags)}</changeset></osm>` })).trim();
          if (!/^\d+$/.test(changeset)) throw new OsmError('OpenStreetMap gave no changeset');
          try {
            // All of it or nothing: if someone changed one of these a moment ago, OpenStreetMap refuses them all.
            await osm(`changeset/${changeset}/upload`, { method: 'POST', body: changeXml(changeset, [...edited.values()]) });
            record(area.map(({ id, station }) => ({ id, station, outcome: 'sent', changeset: Number(changeset), by })));
            sent += area.length;
          } finally {
            // It closes by itself after an hour, so this may fail.
            await osm(`changeset/${changeset}/close`, { method: 'PUT' }).catch(() => {});
          }
        }
        return sent;
      });
      last = run.catch(() => {});
      return run;
    },
  };
}
