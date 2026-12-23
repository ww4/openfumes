import { countryOf, FUELS, type Facilities, type Fuel, type NameEvidence, type PledgeFacility } from '@openfumes/protocol';
import { stockUp } from './anonymous/passes.js';
import type { ActivityView, ChargerRouteView, ChargerView, LonLat, RouteView as RouteResult, StationView } from '@openfumes/scorer/views';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { answerWith, ApiError, getActivity, getBounties, getChargers, getReporter, getStations, getTruckQuestions, type Cached } from './api/client.js';
import { findAddress } from './api/geocode.js';
import { config } from './config.js';
import { checkLogin, onLoginEnded, signInAgain } from './api/session.js';
import { loadChargerFilter } from './charge/ChargerFilters.js';
import { ChargerList } from './charge/ChargerList.js';
import { ChargeReportForm, type ChargeAnswer } from './charge/ChargeReportForm.js';
import { ChargerSheet } from './charge/ChargerSheet.js';
import { useRate } from './exchange.js';
import { formatAge, FUEL_NAMES, unixNow } from './format.js';
import { hasAccount, loadIdentity, onIdentityChange, ownKeys, type Identity } from './identity/identity.js';
import type { Bbox } from './map/MapView.js';
import { chargerMark, stationMarks } from './map/marks.js';
import { TruckBanner } from './map/TruckBanner.js';
import { BountyBanner } from './map/BountyBanner.js';
import { BountyList, byDistance } from './map/BountyList.js';
import { useLists } from './watch/lists.js';
import { WatchPicker } from './watch/WatchPicker.js';
import { ActivityNote } from './map/ActivityNote.js';
import { NearbyList } from './map/NearbyList.js';
import { TabIcon } from './ui/TabIcon.js';
import { cameBack, leave, type Look } from './map/comeBack.js';
import { StationSheet } from './map/StationSheet.js';
import { TruckQuestion } from './map/TruckQuestion.js';
import { MapSearch } from './map/MapSearch.js';
import type { Place } from './api/geocode.js';
import { stationAt } from './map/placeStation.js';
import { placePicker } from './map/placePicker.js';
import { enqueue, flush, pending, type Draft, type ReportDraft } from './outbox/outbox.js';
import { publish } from './outbox/publish.js';
import { Claims } from './pledge/Claims.js';
import { RewardPill } from './reward/RewardPill.js';
import { useRewardNews } from './reward/useRewardNews.js';
import { PledgeForm } from './pledge/PledgeForm.js';
import { publishPledge } from './pledge/pledges.js';
import { useOwedClaims } from './pledge/useOwedClaims.js';
import { nearestStations } from './api/nearest.js';
import { currentPosition, distanceM } from './position.js';
import { PULL_PX, usePull } from './ui/usePull.js';
import { updateApp } from './update.js';
import { Faq } from './help/Faq.js';
import { copyBackupKey } from './profile/Account.js';
import { Profile } from './profile/Profile.js';
import { FacilitiesForm } from './report/FacilitiesForm.js';
import { MissingStation } from './report/MissingStation.js';
import { NameStation } from './report/NameStation.js';
import { ReportForm } from './report/ReportForm.js';
import { shareReport } from './report/share.js';
import { ScanSign, type Found } from './report/ScanSign.js';
import { RouteView } from './route/RouteView.js';
import type { Scanned } from './scan/understand.js';
import { fuelOrder, hasOf } from './truckMode.js';
import { loadSetting, saveSetting } from './settings.js';
import { closeYouPage, useYouPage } from './address.js';
import { Address } from './ui/Address.js';
import { hasConnection } from './wallet/nwc.js';
import { exampleAnswers, exampleFocus } from './preview/example.js';
import { findHotSpot } from './preview/hotspot.js';
import { takeInvite, useAccess } from './access/access.js';
import { Welcome } from './profile/Welcome.js';
import { AskToJoin, accessLabel } from './access/AskToJoin.js';

const MapView = lazy(() => import('./map/MapView.js'));

/** The choice in the fuel menu that is not a fuel */
const ELECTRIC = 'electric';

type Tab = 'map' | 'route' | 'profile';
const TABS: [Tab, string][] = [['map', 'Map'], ['route', 'Route'], ['profile', 'You']];
/** Time for the scorer to score a report that was just sent */
const SCORING_MS = 2000;

/** The server works out where prices are coming in every few minutes, so asking more often than this gains little */
const ACTIVITY_REFRESH_MS = 10 * 60_000;

/** Within this distance of the device, the list measures from the device instead of the middle of the map */
const NEAR_DEVICE_M = 8000;

/** Rewards this close are brought into view when rewards mode is turned on; otherwise all of them are */
const BOUNTY_NEAR_M = 80_000;

/** What the panel shows on top of the current tab */
type Open =
  | { kind: 'station' | 'watch'; station: StationView }
  | { kind: 'pledge'; station: StationView; forTrucks?: boolean }
  | { kind: 'report'; station: StationView; scanned?: Scanned | null; found?: Found }
  | { kind: 'charger' | 'charge'; charger: ChargerView } | { kind: 'pick'; manual?: true } | { kind: 'missing'; trucks?: boolean } | { kind: 'join' } | { kind: 'welcome' } | null;

/**
 * The app. As a `preview`, on the splash page for people without an account: the map and the list, with truck and
 * rewards mode, starting where there are many prices. No tabs, no account, and whatever would send something asks
 * them to join instead.
 */
export function App({ preview = false }: { preview?: boolean } = {}) {
  const [tab, setTab] = useState<Tab>('map');
  const [fuel, setFuel] = useState<Fuel>(() => FUELS.find((f) => f === loadSetting('fuel')) ?? 'regular');
  /** Whether chargers are shown instead of gas stations */
  const [electric, setElectric] = useState(() => loadSetting('fuel') === ELECTRIC);
  const [filter, setFilter] = useState(loadChargerFilter);
  /** Whether only stations that semis can use are shown */
  const [trucks, setTrucks] = useState(() => loadSetting('trucks') === 'yes');
  const [chargers, setChargers] = useState<ChargerView[]>([]);
  /** Set when the app was closed while the person was on a chain's price page, so it opens where they left it */
  const [left] = useState(() => (preview ? null : cameBack()));
  const [open, setOpen] = useState<Open>(left && { kind: 'station', station: left.station });
  const page = useYouPage();
  useEffect(() => { if (page !== null) { setTab('profile'); setOpen(null); } }, [page]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  /** Whether this browser has no account yet, so the person is asked which to use */
  const [newcomer, setNewcomer] = useState(false);
  /** Whether a newcomer came with a beta invitation, which goes to the account they pick */
  const [invited, setInvited] = useState(false);
  const [mine, setMine] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => { if (identity) void ownKeys().then(setMine); }, [identity]);
  const [waiting, setWaiting] = useState(0);
  const [start, setStart] = useState<LonLat | null>(null);
  /** Where the device is now, while the map follows it. Never sent anywhere. */
  const [device, setDevice] = useState<LonLat | null>(null);
  /** Counts the times the person asked the map to go to where they are */
  const [locate, setLocate] = useState(0);
  const [nearby, setNearby] = useState<StationView[]>([]);
  const [mapNote, setMapNote] = useState<string | null>(null);
  /** Whether the map shows too much of the country to load stations */
  const [wide, setWide] = useState(false);
  /** Where stations have recent prices, shown while the map is too wide for stations */
  const [activity, setActivity] = useState<ActivityView | null>(null);
  useEffect(() => {
    const load = () => getActivity().then(({ data }) => setActivity(data), () => {});
    void load();
    const timer = setInterval(load, ACTIVITY_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const [listing, setListing] = useState(false);
  const [middle, setMiddle] = useState<LonLat | null>(null);
  const [version, setVersion] = useState(0);
  const [route, setRoute] = useState<RouteResult | ChargerRouteView | null>(null);
  const [walletConnected, setWalletConnected] = useState(false);
  /** Whether only stations with rewards are shown, from anywhere */
  const [bounties, setBounties] = useState(false);
  const [bountyStations, setBountyStations] = useState<StationView[] | 'failed' | null>(null);
  /** Where the map was last asked to look */
  const [focus, setFocus] = useState<LonLat[] | null>(null);
  /** A place found by search, marked on the map */
  const [pin, setPin] = useState<{ at: LonLat; label: string } | null>(null);
  const watchLists = useLists();
  const { owed, pay, resolve } = useOwedClaims(identity);
  const { news, fresh: unannounced, onSeen: onNewsSeen, onAnnounced } = useRewardNews(preview ? null : identity);
  /** The card says it on the You tab, and a form is no place to interrupt. */
  const onCard = tab === 'profile' && page === null && !open;
  useEffect(() => { if (onCard && unannounced.length > 0) onAnnounced(unannounced); }, [onCard, unannounced, onAnnounced]);
  const announce = unannounced.length > 0 && !onCard && (open === null || open.kind === 'station' || open.kind === 'charger');
  const [backupPrompt, setBackupPrompt] = useState(false);
  /** While the server is in beta, whether this key may send. The preview has no key. */
  const { access, mayReport, ask: askToJoin, seen: seenApproval } = useAccess(identity, !preview);
  const mustJoin = !preview && !mayReport;
  /** Where something that sends goes instead, while it cannot send yet */
  const held: Open = preview ? { kind: 'join' } : newcomer ? { kind: 'welcome' } : mustJoin ? { kind: 'join' } : null;
  const [loginEnded, setLoginEnded] = useState(false);
  useEffect(() => (preview ? undefined : onLoginEnded(setLoginEnded)), [preview]);
  // A login can end while the app sits in the background, so look when it comes back and now and then while it is open.
  useEffect(() => {
    if (preview) return;
    const look = () => { if (document.visibilityState === 'visible') void checkLogin(config.apiUrl); };
    look();
    document.addEventListener('visibilitychange', look);
    const timer = setInterval(look, 5 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', look);
      clearInterval(timer);
    };
  }, [preview]);
  // And when someone starts a report, which is when it matters.
  useEffect(() => { if (open?.kind === 'report' || open?.kind === 'pick') void checkLogin(config.apiUrl); }, [open?.kind]);
  const view = useRef<Bbox | null>(null);
  const look = useRef<Look | null>(null);
  const panel = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // Otherwise a form opened from far down a page starts halfway.
  const shown = open === null ? `${tab} ${page}` : open.kind === 'pick' || open.kind === 'missing' || open.kind === 'join' || open.kind === 'welcome' ? open.kind : `${open.kind} ${'station' in open ? open.station.id : open.charger.id}`;
  useLayoutEffect(() => { panel.current?.scrollTo?.(0, 0); }, [shown]);
  const request = useRef(0);

  const loadStations = useCallback(async (bbox: Bbox) => {
    view.current = bbox;
    setMiddle([(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2]);
    const mine = ++request.current;
    const what = electric ? 'chargers' : trucks ? 'truck stops' : 'stations';
    const load = async <T,>(answer: Promise<Cached<T[]>>, set: (found: T[]) => void) => {
      const show = (found: T[] | null, note: string | null) => {
        if (mine !== request.current) return;
        if (found) set(found);
        setMapNote(note);
        setWide(note === `Zoom in to see ${what}`);
      };
      try {
        const { data, fromCache, fetchedAt } = await answer;
        if (fromCache) show(data, `Showing saved prices from ${formatAge(fetchedAt, unixNow())}`);
        else show(data, data.length === 0 ? `No ${what} found here` : null);
      } catch (error) {
        if (error instanceof ApiError) show([], error.message === 'Zoom in' ? `Zoom in to see ${what}` : error.message);
        else show(null, 'The server is not answering. Prices may be out of date. On public Wi-Fi, such as at a store, try mobile data: some networks block new sites.');
      }
    };
    await (electric ? load(getChargers(bbox, filter), setChargers) : load(getStations(bbox, hasOf(trucks)), setNearby));
  }, [electric, filter, trucks]);
  // The map has not moved, but what it should show has changed.
  useEffect(() => { if (view.current) void loadStations(view.current); }, [loadStations]);

  /** Offer a key backup once, when a key in this browser first has points to lose. */
  const checkPoints = useCallback(async (who: Identity) => {
    if (who.source !== 'local' || loadSetting('backup-offered')) return;
    const points = await getReporter(who.pubkey).then(({ data }) => data.points, () => 0);
    if (points > 0) setBackupPrompt(true);
  }, []);

  const send = useCallback(async (who: Identity) => {
    let shared: boolean | null = null;
    const result = await flush(who, publish, unixNow, async (draft: Draft) => {
      if (!('prices' in draft) || !draft.share) return;
      shared = await shareReport(who, draft).then(() => true, () => false);
    });
    setWaiting(result.left);
    if (result.sent > 0) {
      setTimeout(() => {
        if (view.current) void loadStations(view.current);
        setVersion((v) => v + 1);
        void checkPoints(who);
      }, SCORING_MS);
    }
    return { ...result, shared };
  }, [checkPoints, loadStations]);

  const adopt = useCallback((who: Identity) => {
    setNewcomer(false);
    setOpen((now) => (now?.kind === 'welcome' ? null : now));
    setIdentity(who);
    void checkPoints(who);
    stockUp(who, unixNow).catch(() => {}); // none left this week, or offline
  }, [checkPoints]);

  useEffect(() => {
    if (preview) return;
    const load = () => void loadIdentity().then(adopt);
    // Someone new picks an account first: one made here, or the Nostr account they have. Their invitation waits for it.
    void hasAccount().then((has) => {
      if (has) return load();
      setInvited(Boolean(takeInvite()));
      setNewcomer(true);
      setOpen({ kind: 'welcome' });
    });
    const stop = onIdentityChange(load);
    if (!left) currentPosition().then(setStart, () => {});
    void hasConnection().then(setWalletConnected);
    return stop;
  }, [adopt, left, preview]);

  /** In the preview, whether the prices are examples, because no place has enough real ones yet */
  const [example, setExample] = useState(false);
  useEffect(() => {
    if (!preview) return;
    void findHotSpot().then((spot) => {
      if (spot) return setFocus(spot);
      answerWith(exampleAnswers(unixNow));
      setExample(true);
      setActivity(null);
      setFocus(exampleFocus(unixNow()));
    });
  }, [preview]);

  useEffect(() => {
    if (!identity) return;
    const retry = () => void send(identity);
    retry();
    addEventListener('online', retry);
    const timer = setInterval(() => void pending().then((drafts) => { if (drafts.length > 0) retry(); }), 60_000);
    return () => {
      removeEventListener('online', retry);
      clearInterval(timer);
    };
  }, [identity, send]);

  async function submit(draft: ReportDraft, station: StationView) {
    // For the post only, so a slow or missing answer must not hold up the report.
    const place = draft.share ? await Promise.race([findAddress(station).catch(() => null), new Promise<null>((r) => setTimeout(r, 2000, null))]) : null;
    await enqueue({ ...draft, place });
    return identity ? send(identity) : { sent: 0, left: 1 };
  }

  /** Whether points and rewards are paused for more places, once the server has scored what was just sent */
  async function isAtLimit(): Promise<boolean> {
    if (!identity) return false;
    await new Promise((r) => setTimeout(r, SCORING_MS));
    const { data, fromCache } = await getReporter(identity.pubkey);
    return !fromCache && data.atLimit === true;
  }

  async function nameStation(station: StationView, name: string, evidence: NameEvidence) {
    await enqueue({ localId: crypto.randomUUID(), stationId: station.id, lat: station.lat, lon: station.lon, observedAt: unixNow(), name, evidence, forOsm: true });
    return identity ? send(identity) : { left: 1 };
  }
  const askName = (station: StationView, receiptName: string | null = null) => (
    <NameStation key={station.id} station={station} mine={mine} receiptName={receiptName} onName={(name, evidence) => nameStation(station, name, evidence)} />
  );

  /** `forOsm` only where the person was told that OpenStreetMap may get it. */
  async function reportFacilities(station: StationView, facilities: Facilities, forOsm = true) {
    await enqueue({ localId: crypto.randomUUID(), stationId: station.id, lat: station.lat, lon: station.lon, observedAt: unixNow(), facilities, forOsm });
    return identity ? send(identity) : { left: 1 };
  }

  async function reportCharge({ id, name, lat, lon }: ChargerView, answer: ChargeAnswer) {
    await enqueue({ localId: crypto.randomUUID(), chargerId: id, chargerName: name, lat, lon, observedAt: unixNow(), ...answer });
    return identity ? send(identity) : { left: 1 };
  }

  async function pledge(station: StationView, terms: { fuel: Fuel | null; facility: PledgeFacility | null; sats: number; days: number }) {
    if (!identity) throw new Error('No key yet');
    await publishPledge(identity, { stationId: station.id, stationName: station.name, lat: station.lat, lon: station.lon, ...terms }, unixNow);
    setTimeout(() => {
      if (view.current) void loadStations(view.current);
      setVersion((v) => v + 1);
    }, SCORING_MS);
  }

  const choose = (next: Tab) => {
    cancelPick();
    // The Map tab again, with nothing open over the map: go to where the device is, as the location button does.
    if (next === 'map' && tab === 'map' && open === null && !listing) {
      setPin(null);
      setLocate((n) => n + 1);
      return;
    }
    closeYouPage();
    setTab(next);
    setOpen(null);
    setListing(false);
  };
  const chooseFuel = (value: string) => {
    const picked = FUELS.find((f) => f === value);
    if (picked) setFuel(picked);
    setElectric(!picked);
    if (!picked !== electric) setOpen(null);
    saveSetting('fuel', value);
  };
  /** Truck mode starts with diesel, or DEF if that was chosen. Leaving it goes back to the fuel from before. */
  const chooseTrucks = (on: boolean, next = on ? (fuel === 'def' && !electric ? 'def' : 'diesel') : loadSetting('fuel-before-trucks')) => {
    if (on) saveSetting('fuel-before-trucks', electric ? ELECTRIC : fuel);
    setTrucks(on);
    saveSetting('trucks', on ? 'yes' : 'no');
    if (next) chooseFuel(next);
  };
  /** Rewards mode shows every station with sats waiting, and brings the nearest of them into view. */
  const chooseBounties = (on: boolean) => {
    setBounties(on);
    setOpen(null);
    if (!on) return;
    setBountyStations(null);
    getBounties().then(
      ({ data }) => {
        setBountyStations(data);
        const near = here ? byDistance(data, here).filter(({ awayM }) => awayM! < BOUNTY_NEAR_M).slice(0, 10) : [];
        const points = near.length > 0 ? [here!, ...near.map(({ station }) => [station.lon, station.lat] as LonLat)] : data.map((s) => [s.lon, s.lat] as LonLat);
        if (points.length > 0) setFocus(points);
      },
      () => setBountyStations('failed'),
    );
  };
  /** Open a station from elsewhere in the app, on the map. */
  const goToStation = (station: StationView) => {
    closeYouPage();
    setTab('map');
    setListing(false);
    setOpen({ kind: 'station', station });
    setFocus([[station.lon, station.lat]]);
  };
  /**
   * A place found by search: when it is clearly a station, such as a travel center by name, open that station; otherwise
   * mark the place with a pin. The map moves there at once either way.
   */
  // The picker lives as long as the app; it reaches the newest goToStation through this.
  const goToStationRef = useRef(goToStation);
  goToStationRef.current = goToStation;
  const picker = useRef<ReturnType<typeof placePicker> | null>(null);
  picker.current ??= placePicker({
    find: (place) => stationAt(place),
    show: (place) => { setPin({ at: place.at, label: place.label }); setFocus([place.at]); },
    open: (station) => { setPin(null); goToStationRef.current(station); },
  });
  const showPlace = (place: Place) => picker.current!.pick(place);
  /** The person moved on, so a place still being looked up must not pull the map back */
  const cancelPick = () => picker.current?.cancel();
  const report = (station: StationView) => setOpen(held ?? { kind: 'report', station });
  const showStation = (station: StationView) => { cancelPick(); setOpen({ kind: 'station', station }); };
  // Prices reload after a report is sent, so show the newest copy of the open station.
  const refreshed = (station: StationView) =>
    nearby.find((s) => s.id === station.id) ?? (Array.isArray(bountyStations) ? bountyStations.find((s) => s.id === station.id) : undefined) ?? station;
  /** For a link that opens beside the app: what to go back to, should the phone close the app meanwhile */
  const leaveFrom = (station: StationView) => (preview ? undefined : () => leave({ station: refreshed(station), look: look.current }));
  const showBounties = bounties && !electric;

  // While a new route for the other kind is on its way, the old one's line stays but its stops do not fit.
  const onRoute = tab === 'route' && route !== null;
  const shownActivity = wide && !electric && !onRoute && !showBounties && activity && activity.cells.length > 0 ? activity : null;
  const shownStations = onRoute ? ('stations' in route ? route.stations : []) : showBounties ? (Array.isArray(bountyStations) ? bountyStations : []) : nearby;
  const shownChargers = onRoute ? ('chargers' in route ? route.chargers : []) : chargers;
  const bothCountries = useMemo(() => new Set(shownStations.map((s) => countryOf(s))).size > 1, [shownStations]);
  const rate = useRate(bothCountries);
  const marks = useMemo(
    () => (electric ? shownChargers.map(chargerMark) : stationMarks(shownStations, fuel, rate)),
    [electric, shownStations, shownChargers, fuel, rate],
  );
  const refreshedCharger = (charger: ChargerView) => shownChargers.find((c) => c.id === charger.id) ?? charger;
  const showCharger = (charger: ChargerView) => setOpen({ kind: 'charger', charger });
  const select = (id: string) => {
    const station = shownStations.find((s) => s.id === id);
    const charger = shownChargers.find((c) => c.id === id);
    if (electric && charger) showCharger(charger);
    else if (!electric && station) showStation(station);
  };
  const panelOpen = open !== null || tab !== 'map';

  /**
   * Pulled down on the map or the list: find the device again, reload prices, and look for a newer app. On the map, the
   * nearest station opens, and the list measures from the device again.
   */
  const refresh = useCallback(async () => {
    void updateApp();
    const here = await currentPosition(true).catch(() => null);
    if (here) setStart(here); // the map moves there, which loads its stations again
    setVersion((v) => v + 1);
    if (view.current) void loadStations(view.current);
    if (!here || listing || electric) return;
    const nearest = (await nearestStations(here).catch(() => null))?.stations[0];
    if (nearest) setOpen((now) => now ?? { kind: 'station', station: nearest.station });
  }, [listing, electric, loadStations]);
  const pull = usePull(root, !preview && tab === 'map' && open === null, refresh);
  const located = device ?? start;
  const isDevice = located !== null && (middle === null || distanceM(located, middle) < NEAR_DEVICE_M);
  const here = isDevice ? located : middle;

  return (
    <div ref={root} className={`app ${preview ? 'preview' : ''} ${panelOpen ? 'panel-open' : listing ? 'list-open' : ''}`}>
      {pull.state !== 'idle' && (
        <p className="pull" role="status" style={pull.state === 'pulling' ? { transform: `translate(-50%, ${Math.min(pull.px, PULL_PX * 1.5) / 2}px)` } : undefined}>
          {pull.state === 'refreshing' ? 'Refreshing…' : pull.px >= PULL_PX ? 'Release to refresh' : 'Pull to refresh'}
        </p>
      )}
      <div className="top">
      <header className="bar">
        <h1><img src="/logo.svg" alt="" width="23" height="40" /><span>OpenFumes</span></h1>
        {!panelOpen && (
          <button type="button" className="toggle" onClick={() => setListing(!listing)}>{listing ? 'Map' : 'List'}</button>
        )}
        <label className="fuel">
          <span className="visually-hidden">Fuel</span>
          <select
            value={electric ? ELECTRIC : fuel}
            onChange={(e) => {
              // There are no chargers for semis here.
              if (trucks && e.target.value === ELECTRIC) chooseTrucks(false, ELECTRIC);
              else chooseFuel(e.target.value);
            }}
          >
            {fuelOrder(trucks).map((f) => <option key={f} value={f}>{FUEL_NAMES[f]}</option>)}
            <option value={ELECTRIC}>Electric</option>
          </select>
        </label>
      </header>
        {trucks && !electric && (
          <TruckBanner
            onOff={() => chooseTrucks(false)}
            findQuestions={async () => (view.current ? (await getTruckQuestions(view.current)).data : [])}
            onOpen={showStation}
            onMissing={() => setOpen({ kind: 'missing', trucks: true })}
          />
        )}
        {showBounties && <BountyBanner onOff={() => chooseBounties(false)} />}
        {announce && (
          <RewardPill
            key={unannounced.map((c) => c.id).join()}
            rewards={unannounced}
            onOpen={() => { onAnnounced(unannounced); choose('profile'); }}
            onGone={() => onAnnounced(unannounced)}
          />
        )}
      </div>

      <main className="map-area">
        <Suspense fallback={<p className="map-note">Loading the map…</p>}>
          <MapView
            marks={marks}
            line={onRoute ? route.line : null}
            selectedId={open && 'station' in open ? open.station.id : open && 'charger' in open ? open.charger.id : null}
            start={start}
            resume={left?.look ?? null}
            onSelect={select}
            onMove={(bbox, at) => { look.current = at; void loadStations(bbox); }}
            trucks={electric ? null : trucks}
            onTrucks={chooseTrucks}
            bounties={electric ? null : bounties}
            onBounties={chooseBounties}
            focus={focus}
            pin={pin}
            mayFollow={!preview && tab === 'map' && open === null && !listing && pin === null}
            locate={locate}
            onLocate={() => { cancelPick(); setPin(null); }}
            onUserMove={cancelPick}
            onPosition={setDevice}
            activity={shownActivity}
            cooperative={preview && window.top !== window.self}
          />
        </Suspense>
        {loginEnded && (
          <div className="map-note" role="alert">
            <p>Your login has ended. Reports you have not sent are saved.</p>
            <button type="button" className="link" onClick={signInAgain}>Log in again</button>
          </div>
        )}
        {shownActivity && !loginEnded && <ActivityNote days={shownActivity.days} />}
        {example && <p className="map-note" role="status">Example prices. Not enough drivers have reported real ones yet.</p>}
        {mapNote && !example && !shownActivity && !loginEnded && !onRoute && !showBounties && <p className="map-note" role="status">{mapNote}</p>}
        {!panelOpen && !preview && (
          <MapSearch
            near={() => (view.current ? [(view.current[0] + view.current[2]) / 2, (view.current[1] + view.current[3]) / 2] : null)}
            onStation={(station) => { cancelPick(); goToStation(station); }}
            onPlace={showPlace}
          />
        )}
        {!panelOpen && !electric && !preview && (
          <button type="button" className="button report-here" onClick={() => setOpen(held ?? { kind: 'pick' })}>{mustJoin && access ? accessLabel(access) : 'Report prices'}</button>
        )}
        {!panelOpen && preview && (
          <a className="button report-here" href="/open" target="_top">Open the app</a>
        )}
      </main>

      <aside className="panel" ref={panel}>
        {access?.justApproved && (
          <div className="prompt" role="status">
            <p>You're in. This app can report prices now. Thanks for testing!</p>
            <button type="button" className="link" onClick={seenApproval}>OK</button>
          </div>
        )}
        {backupPrompt && tab !== 'profile' && <BackupPrompt onDone={() => { setBackupPrompt(false); saveSetting('backup-offered', 'yes'); }} />}

        {open?.kind === 'charger' && (
          <ChargerSheet
            charger={refreshedCharger(open.charger)}
            now={unixNow}
            onReport={() => setOpen({ kind: 'charge', charger: refreshedCharger(open.charger) })}
            onClose={() => setOpen(null)}
          />
        )}
        {open?.kind === 'charge' && (
          <section className="stack">
            <header className="sheet-header">
              <div>
                <h2>{open.charger.name}</h2>
                <p className="muted">{open.charger.address}</p>
              </div>
              <button type="button" className="link" onClick={() => showCharger(open.charger)}>Cancel</button>
            </header>
            <ChargeReportForm key={open.charger.id} charger={open.charger} isAtLimit={isAtLimit} onSubmit={(answer) => reportCharge(open.charger, answer)} onClose={() => showCharger(open.charger)} />
          </section>
        )}
        {open?.kind === 'station' && (
          <StationSheet
            station={refreshed(open.station)}
            rate={rate}
            trucks={trucks}
            now={unixNow}
            onReport={() => report(refreshed(open.station))}
            onPledge={() => setOpen(held ?? { kind: 'pledge', station: open.station })}
            onWatch={() => setOpen(preview ? { kind: 'join' } : { kind: 'watch', station: open.station })}
            watched={watchLists.some((l) => l.stations.some((s) => s.id === open.station.id))}
            onLeave={leaveFrom(open.station)}
            onClose={() => setOpen(null)}
            question={held === null && mine !== null && (refreshed(open.station).truckQuestion || refreshed(open.station).truckSats !== undefined) && (
              <TruckQuestion
                key={open.station.id}
                station={refreshed(open.station)}
                answered={(refreshed(open.station).facilitySuggestions ?? []).some((s) => s.facility === 'trucks' && mine.has(s.by))}
                onAnswer={(has) => reportFacilities(open.station, { trucks: has })}
                onPledge={() => setOpen({ kind: 'pledge', station: open.station, forTrucks: true })}
              />
            )}
            facts={mine === null || held !== null ? undefined : (done, confirm) => <FacilitiesForm key={open.station.id} station={refreshed(open.station)} mine={mine} trucks={trucks || confirm} confirmTrucks={confirm} onSend={(answers) => reportFacilities(open.station, answers)} onDone={done} />}
          >
            {held === null && askName(refreshed(open.station))}
          </StationSheet>
        )}
        {open?.kind === 'welcome' && <Welcome invited={invited} onIdentity={adopt} />}
        {open?.kind === 'join' && !preview && access && (
          <AskToJoin access={access} onAsk={askToJoin} onClose={() => setOpen(null)} />
        )}
        {open?.kind === 'join' && preview && (
          <section className="stack">
            <header className="sheet-header">
              <h2>Join the beta</h2>
              <button type="button" className="link" onClick={() => setOpen(null)}>Back</button>
            </header>
            <p>Reporting prices, rewards and watch lists are for beta testers for now. Anyone can look around.</p>
            <a className="button" href="/#beta" target="_top">Request beta access</a>
          </section>
        )}
        {open?.kind === 'report' && (
          <section className="stack">
            <header className="sheet-header">
              <div>
                <h2>{open.station.name}</h2>
                <Address station={open.station} />
              </div>
              <button type="button" className="link" onClick={() => showStation(open.station)}>Cancel</button>
            </header>
            <ReportForm key={open.station.id} station={open.station} selectedFuel={fuel} trucks={trucks} onSells={(facility) => reportFacilities(open.station, { [facility]: true }, false)} now={unixNow} scanned={open.scanned ?? null} found={open.found ?? null} onOtherStation={() => setOpen({ kind: 'pick', manual: true })} canShare={identity !== null && !identity.fresh} identity={identity} loginEnded={loginEnded} isAtLimit={isAtLimit} onSubmit={(draft) => submit(draft, open.station)} onClose={() => showStation(open.station)} after={(receiptName) => askName(open.station, receiptName)} />
          </section>
        )}
        {open?.kind === 'pledge' && (
          <section className="stack">
            <header className="sheet-header">
              <div>
                <h2>Pledge sats at {open.station.name}</h2>
                <Address station={open.station} />
              </div>
              <button type="button" className="link" onClick={() => showStation(open.station)}>Cancel</button>
            </header>
            <PledgeForm fuel={fuel} forTrucks={open.forTrucks ?? false} pricePage={refreshed(open.station).pricePage} onLeave={leaveFrom(open.station)} onSubmit={(terms) => pledge(open.station, terms)} onClose={() => showStation(open.station)} />
          </section>
        )}
        {open?.kind === 'watch' && (
          <section className="stack">
            <header className="sheet-header">
              <div>
                <h2>Watch {open.station.name}</h2>
                <Address station={open.station} />
              </div>
              <button type="button" className="link" onClick={() => showStation(open.station)}>Back</button>
            </header>
            <WatchPicker station={refreshed(open.station)} identity={identity} onClose={() => showStation(open.station)} />
          </section>
        )}
        {open?.kind === 'pick' && (
          <section className="stack">
            <header className="sheet-header">
              <h2>Which station?</h2>
              <button type="button" className="link" onClick={() => setOpen(null)}>Cancel</button>
            </header>
            <ScanSign auto={!open.manual} onPick={(station, scanned, found) => setOpen({ kind: 'report', station, scanned, found })} />
            <button type="button" className="link" onClick={() => setOpen({ kind: 'missing' })}>Station not on the map?</button>
          </section>
        )}
        {open?.kind === 'missing' && (
          <section className="stack">
            <header className="sheet-header">
              <h2>{open.trucks ? 'A truck stop not on the map' : 'A station not on the map'}</h2>
              <button type="button" className="link" onClick={() => setOpen(null)}>Cancel</button>
            </header>
            <MissingStation trucks={open.trucks ?? false} onPick={(station) => setOpen(open.trucks ? { kind: 'station', station } : { kind: 'report', station })} onClose={() => setOpen(null)} />
          </section>
        )}

        {/* Kept while hidden, so opening a station does not lose the route. */}
        <div hidden={tab !== 'route' || open !== null}>
          <RouteView fuel={fuel} trucks={trucks} charging={electric ? filter : null} onFilter={setFilter} onSelectCharger={showCharger} onSelect={showStation} onReport={report} onResult={(found) => { if (found) cancelPick(); setRoute(found); }} onShowPlace={(place) => { setTab('map'); setListing(false); void showPlace(place); }} />
        </div>
        {tab === 'profile' && !open && newcomer && <Welcome invited={invited} onIdentity={adopt} />}
        {tab === 'profile' && !open && identity && (
          <Profile
            identity={identity}
            waiting={waiting}
            walletConnected={walletConnected}
            onWallet={setWalletConnected}
            onIdentity={setIdentity}
            onShowStation={goToStation}
            fuel={fuel}
            mapStations={nearby}
            news={news}
            onNewsSeen={onNewsSeen}
            routeStations={route && 'stations' in route ? route.stations : []}
            onReport={(station) => { closeYouPage(); setTab('map'); report(station); }}
          >
            <Claims owed={owed} walletConnected={walletConnected} onPay={pay} onResolve={resolve} onConnect={() => { location.hash = '#you/payment'; }} />
          </Profile>
        )}
        {tab === 'map' && !open && here && electric && (
          <ChargerList here={here} isDevice={isDevice} filter={filter} onFilter={setFilter} onSelect={showCharger} />
        )}
        {tab === 'map' && !open && showBounties && (
          <BountyList bounties={bountyStations} here={here} isDevice={isDevice} fuel={fuel} onSelect={showStation} onReport={report} />
        )}
        {tab === 'map' && !open && here && !electric && !showBounties && (
          <NearbyList here={here} isDevice={isDevice} fuel={fuel} trucks={trucks} onTrucks={() => chooseTrucks(true)} version={version} onSelect={showStation} onReport={report} />
        )}
      </aside>

      {!preview && <nav className="tabs" aria-label="Main">
        {TABS.map(([id, name]) => (
          <button type="button" key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => choose(id)}>
            <TabIcon tab={id} />
            <span>{name}</span>
            {id === 'profile' && waiting + owed.length + news.length > 0 && (
              <span className="badge">{waiting + owed.length + news.length}<span className="visually-hidden"> waiting for you</span></span>
            )}
          </button>
        ))}
      </nav>}
      <Faq />
    </div>
  );
}

function BackupPrompt({ onDone }: { onDone: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="prompt" role="status">
      <p>{message ?? 'You earned your first points. They belong to an account that is saved only in this browser, so keep a backup key.'}</p>
      {message ? (
        <button type="button" className="link" onClick={onDone}>Done</button>
      ) : (
        <>
          <button type="button" className="link" onClick={() => void copyBackupKey().then(setMessage)}>Copy backup key</button>
          <button type="button" className="link" onClick={onDone}>Not now</button>
        </>
      )}
    </div>
  );
}
