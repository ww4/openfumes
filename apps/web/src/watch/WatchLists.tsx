import type { StationView } from '@openfumes/scorer/views';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { getStationsById } from '../api/client.js';
import { formatAge, formatSats, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { NotPublished } from '../outbox/publish.js';
import { bestPrice } from '../prices.js';
import { Reward } from '../ui/Reward.js';
import { StationRow } from '../ui/StationRow.js';
import type { Fuel } from '@openfumes/protocol';
import { addStations, DEFAULT_TERMS, loadTerms, MAX_REWARD_LISTS, MAX_STATIONS, newList, saveTerms, useLists, type RewardTerms, type WatchList } from './lists.js';
import { addWarning, rewardWarning } from './onlinePrices.js';
import { deleteList, describeTerms, resendAll, updateList } from './reward.js';

interface Props {
  identity: Identity;
  fuel: Fuel;
  /** Stations on the map now, which can all be added at once */
  mapStations: StationView[];
  /** Stations along the route, if one is shown */
  routeStations: StationView[];
  walletConnected: boolean;
  onShowStation: (station: StationView) => void;
  onReport: (station: StationView) => void;
}

const SENT_FAILED = 'Saved on this device, but the server did not take the change to the reward. It is sent again with your next change.';
const failureOf = (problem: unknown) =>
  problem instanceof NotPublished && problem.refusal ? `Saved on this device, but the server refused the reward: ${problem.refusal}.` : SENT_FAILED;

/** Watch lists, with the reward each can pay, and what all rewards are worth. */
export function WatchLists(props: Props) {
  const lists = useLists();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = lists.find((l) => l.id === openId);
  if (open) return <ListPage {...props} list={open} onBack={() => setOpenId(null)} />;
  return (
    <div className="stack">
      <p className="muted">
        Keep stations you pass often together and see their prices in one place. A list can also pay a small reward to drivers who report a
        price at its stations after a few days without one, so that more of them stay up to date.
      </p>
      {lists.length === 0 ? (
        <p>You have no watch lists yet. Start one here, or with Watch on any station.</p>
      ) : (
        <ul className="watch-lists">
          {lists.map((l) => (
            <li key={l.id}>
              <button type="button" className="row-main" onClick={() => setOpenId(l.id)}>
                <span className="row-name">{l.name}</span>
                <span className="muted">
                  {l.stations.length === 1 ? '1 station' : `${l.stations.length} stations`}
                  {l.reward.on ? `, reward on, up to ${formatSats(l.reward.capSats)} a month` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <NewList onCreated={(l) => setOpenId(l.id)} />
      <TermsForm identity={props.identity} />
    </div>
  );
}

function NewList({ onCreated }: { onCreated: (list: WatchList) => void }) {
  const id = useId();
  const [name, setName] = useState('');
  function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    onCreated(newList(name.trim()));
    setName('');
  }
  return (
    <form className="inline-form" onSubmit={create}>
      <div className="field">
        <label htmlFor={`${id}-name`}>New list</label>
        <input id={`${id}-name`} value={name} maxLength={60} placeholder="Such as Commute or Trip to Lexington" onChange={(e) => setName(e.target.value)} />
      </div>
      <button type="submit" className="button secondary" disabled={!name.trim()}>Create list</button>
    </form>
  );
}

/** What every list pays, set once for all of them. */
function TermsForm({ identity }: { identity: Identity }) {
  const id = useId();
  const lists = useLists();
  const [terms, setTerms] = useState<RewardTerms>(loadTerms);
  const [text, setText] = useState(() => Object.fromEntries(Object.entries(terms).map(([k, v]) => [k, String(v)])) as Record<keyof RewardTerms, string>);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fields: [keyof RewardTerms, string][] = [
    ['startSats', 'Reward to start with, in sats'],
    ['dailySats', 'Added each day, in sats'],
    ['maxSats', 'Most at one station, in sats'],
    ['afterDays', 'Days without a price first'],
  ];
  const numbers = Object.fromEntries(Object.entries(text).map(([k, v]) => [k, Number(v)])) as unknown as RewardTerms;
  const problem =
    Object.values(text).some((v) => !/^\d+$/.test(v)) ? 'Use whole numbers.'
    : numbers.startSats < 1 ? 'The reward has to start at 1 sat or more.'
    : numbers.maxSats < numbers.startSats ? 'The most at one station cannot be less than the reward it starts with.'
    : numbers.maxSats > 5000 || numbers.dailySats > 5000 ? 'The server takes at most 5,000 sats for one station. For more, pledge.'
    : numbers.afterDays < 1 || numbers.afterDays > 30 ? 'Pick from 1 to 30 days.'
    : null;
  const changed = !problem && fields.some(([k]) => numbers[k] !== terms[k]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (problem || !changed) return;
    setBusy(true);
    setNote(null);
    saveTerms(numbers);
    setTerms(numbers);
    try {
      await resendAll(identity, numbers, unixNow);
      setNote(lists.some((l) => l.reward.on) ? 'Saved, and your lists with a reward now pay this.' : 'Saved.');
    } catch (failure) {
      setNote(failureOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={save} noValidate>
      <h3>Reward amounts</h3>
      <p className="muted">
        These are the same for all your lists. Keep them small: they are a thank-you for keeping prices fresh, and a reward that grows fast
        gives drivers a reason to wait. Suggested: {DEFAULT_TERMS.startSats} sats, {DEFAULT_TERMS.dailySats} more a day, at most {DEFAULT_TERMS.maxSats}, after {DEFAULT_TERMS.afterDays} days.
      </p>
      <div className="terms">
        {fields.map(([key, label]) => (
          <div className="field" key={key}>
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <input id={`${id}-${key}`} inputMode="numeric" autoComplete="off" value={text[key]} onChange={(e) => { setText({ ...text, [key]: e.target.value.replace(/\D/g, '') }); setNote(null); }} />
          </div>
        ))}
      </div>
      {problem ? <p className="error" role="alert">{problem}</p> : <p className="muted">{describeTerms(numbers)} Reaching the most takes {Math.ceil((numbers.maxSats - numbers.startSats) / Math.max(numbers.dailySats, 1))} days.</p>}
      {note && <p role="status">{note}</p>}
      <button type="submit" className="button secondary" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save amounts'}</button>
    </form>
  );
}

function ListPage({ identity, fuel, list, mapStations, routeStations, walletConnected, onShowStation, onReport, onBack }: Props & { list: WatchList; onBack: () => void }) {
  const id = useId();
  const lists = useLists();
  const [views, setViews] = useState<StationView[] | 'failed' | null>(null);
  /** The stations `views` is about, since those of a list that just changed are still on their way */
  const [viewsOf, setViewsOf] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [cap, setCap] = useState(String(list.reward.capSats));
  const [confirming, setConfirming] = useState(false);
  const terms = loadTerms();
  const ids = list.stations.map((s) => s.id).join(',');

  useEffect(() => {
    let current = true;
    if (list.stations.length === 0) { setViews([]); setViewsOf(ids); return; }
    getStationsById(list.stations.map((s) => s.id)).then(({ data }) => { if (current) { setViews(data); setViewsOf(ids); } }, () => { if (current) setViews('failed'); });
    return () => { current = false; };
  }, [ids]);

  const change = async (next: (l: WatchList) => WatchList, done?: string) => {
    setNote(null);
    try {
      await updateList(identity, list.id, next, terms, unixNow);
      if (done) setNote(done);
    } catch (failure) {
      setNote(failureOf(failure));
    }
  };
  const add = (stations: StationView[]) => {
    let added = 0;
    void change((l) => { const r = addStations(l, stations); added = r.added; return r.list; }).then(() =>
      setNote((n) => n ?? (added === 0 ? 'Those stations were already on the list.' : `Added ${added === 1 ? '1 station' : `${added} stations`}.`)));
  };
  const fresh = (stations: StationView[]) => stations.filter((s) => !list.stations.some((w) => w.id === s.id));
  const [onMap, onRoute] = [fresh(mapStations), fresh(routeStations)];
  const otherRewards = lists.filter((l) => l.reward.on && l.id !== list.id).length;
  const capNumber = Number(cap);
  const capProblem = !/^\d+$/.test(cap) || capNumber < 1 ? 'Enter a whole number of sats.' : capNumber > 1_000_000 ? 'The server takes at most 1,000,000 sats a month.' : null;

  const turnOn = () => {
    setConfirming(false);
    void change((l) => ({ ...l, reward: { ...l.reward, on: true, since: unixNow(), capSats: capNumber } }), 'The reward is on. Drivers see it on the map.');
  };
  const turnOff = () => void change((l) => ({ ...l, reward: { ...l.reward, on: false, since: null } }), 'The reward is off.');
  const remove = async () => {
    if (!confirm(`Delete the list ${list.name}?`)) return;
    try {
      await deleteList(identity, list.id, terms, unixNow);
      onBack();
    } catch (failure) {
      setNote(failureOf(failure));
    }
  };
  const list_ = views === null ? null : views === 'failed' ? null : views;
  const online = new Set(list_?.filter((s) => s.pricePage).map((s) => s.id));
  const beforeOn = list_ && viewsOf === ids ? rewardWarning(list_, list.stations.length) : null;
  const full = list.stations.length >= MAX_STATIONS;
  const beforeAdd = list.reward.on && !full ? addWarning([...new Map([...onMap, ...onRoute].map((s) => [s.id, s])).values()]) : null;
  const total = list_?.reduce((sum, s) => sum + (s.autoSats ?? 0), 0) ?? 0;

  return (
    <div className="stack">
      <header className="sheet-header">
        <h3>{list.name}</h3>
        <button type="button" className="link" onClick={onBack}>All lists</button>
      </header>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <input id={`${id}-name`} value={list.name} maxLength={60} onChange={(e) => void change((l) => ({ ...l, name: e.target.value }))} />
      </div>

      <section className="stack" aria-label="Stations">
        {list.stations.length === 0 && <p>No stations yet. Add the ones on the map or along your route below, or use Watch on any station.</p>}
        {views === null && list.stations.length > 0 && <p role="status">Finding prices…</p>}
        {views === 'failed' && <p>The server did not answer, so prices cannot be shown.</p>}
        {list_ && list_.length > 0 && (
          <ol className="rows">
            {list_.map((s) => {
              const price = bestPrice(s, fuel);
              return (
                <StationRow key={s.id} station={s} fuel={fuel} place={price ? '' : lastSeen(s)} onSelect={onShowStation} onReport={onReport} />
              );
            })}
          </ol>
        )}
        {list.stations.length > 0 && (
          <details>
            <summary>Remove stations</summary>
            <ul className="checks">
              {list.stations.map((s) => (
                <li key={s.id} className="ledger">
                  <span>{s.name}{online.has(s.id) && <span className="muted"> (posts prices online)</span>}</span>
                  <button type="button" className="link row-remove" onClick={() => void change((l) => ({ ...l, stations: l.stations.filter((w) => w.id !== s.id) }))}>Remove</button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="actions">
          <button type="button" className="button secondary" disabled={onMap.length === 0 || list.stations.length >= MAX_STATIONS} onClick={() => add(onMap)}>
            {onMap.length === 0 ? 'No new stations on the map' : `Add ${onMap.length === 1 ? 'the 1 station' : `the ${onMap.length} stations`} on the map`}
          </button>
          {routeStations.length > 0 && (
            <button type="button" className="button secondary" disabled={onRoute.length === 0 || list.stations.length >= MAX_STATIONS} onClick={() => add(onRoute)}>
              {onRoute.length === 0 ? 'Route stations all added' : `Add ${onRoute.length === 1 ? 'the 1 station' : `the ${onRoute.length} stations`} along your route`}
            </button>
          )}
        </div>
        {beforeAdd && <p className="notice">{beforeAdd}</p>}
        {full && <p className="muted">A list holds up to {MAX_STATIONS} stations.</p>}
      </section>

      <section className="stack" aria-label="Reward">
        <h3>Reward</h3>
        <p className="muted">{describeTerms(terms)} You set these amounts for all your lists, under All lists.</p>
        {list.reward.on ? (
          <>
            <p>
              On, for up to {formatSats(list.reward.capSats)} a month.
              {total > 0 && <> Waiting now: <Reward sats={total} verified={false} auto />.</>}
            </p>
            <button type="button" className="button secondary" onClick={turnOff}>Turn the reward off</button>
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor={`${id}-cap`}>Spend at most this many sats a month</label>
              <input id={`${id}-cap`} inputMode="numeric" autoComplete="off" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} aria-invalid={capProblem ? true : undefined} />
            </div>
            {capProblem && cap !== '' && <p className="error" role="alert">{capProblem}</p>}
            {confirming ? (
              <div className="notice stack">
                <p>
                  With the reward on, the stations on this list are public, so that drivers and the server can see them. Its name stays on this
                  device. Rewards are paid from your connected wallet when the app is open: drivers with a record are paid at once, and you are
                  asked about the rest.
                </p>
                {beforeOn && <p>{beforeOn}</p>}
                {!walletConnected && <p>You have no wallet connected yet. Connect one under Payment, or you will be asked to pay each reward by hand.</p>}
                <div className="actions">
                  <button type="button" className="button" onClick={turnOn}>Turn it on</button>
                  <button type="button" className="button secondary" onClick={() => setConfirming(false)}>Not now</button>
                </div>
              </div>
            ) : (
              <button type="button" className="button" disabled={!!capProblem || list.stations.length === 0 || otherRewards >= MAX_REWARD_LISTS} onClick={() => setConfirming(true)}>
                Turn on a reward
              </button>
            )}
            {otherRewards >= MAX_REWARD_LISTS && <p className="muted">You can have a reward on {MAX_REWARD_LISTS} lists at once.</p>}
          </>
        )}
      </section>
      {note && <p role="status">{note}</p>}
      <button type="button" className="link" onClick={() => void remove()}>Delete this list</button>
    </div>
  );
}

/** When a station last had a price, for a station without a current one */
function lastSeen(s: StationView): string {
  const newest = Math.max(0, ...s.prices.map((p) => p.observedAt));
  return newest === 0 ? 'No price yet' : `Last price ${formatAge(newest, unixNow())}`;
}
