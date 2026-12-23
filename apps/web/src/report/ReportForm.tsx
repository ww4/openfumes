import { COUNTRIES, countryOf, formatMills, type Country, type Facility, type Fuel, type PriceEvidence, type PriceLine } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { EARNING_STATIONS, priceBand, sameMills } from '@openfumes/scoring';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { findAddress } from '../api/geocode.js';
import { signInAgain } from '../api/session.js';
import type { Identity } from '../identity/identity.js';
import { EXTRA_FUELS, formatAge, formatDistance, FUEL_NAMES, fuelWord } from '../format.js';
import type { ReportDraft } from '../outbox/outbox.js';
import { currentPosition, distanceM } from '../position.js';
import { facilityOf, fuelOrder, isSold } from '../truckMode.js';
import { officialTime, shownPrices } from '../prices.js';
import { likelyInstead } from '../scan/lookalike.js';
import { sameStreet } from '../scan/receipt.js';
import type { Scanned } from '../scan/understand.js';
import { whenSeen } from '../scan/when.js';
import { loadSetting, saveSetting } from '../settings.js';
import { Price } from '../ui/Price.js';
import { Anonymously } from './Anonymously.js';
import { ScanPhoto } from './ScanPhoto.js';
import { useTrail } from './useTrail.js';
import { formatPriceInput, readPriceInput, validatePriceInput } from './validate.js';

/** Further than this from the pump, someone may have picked the wrong station */
const FAR_M = 800;
/** A price on a photo that is further than this from the usual one is marked for checking */
const UNUSUAL = 0.25;

interface Props {
  station: StationView;
  /** The fuel chosen in the app */
  selectedFuel: Fuel;
  /** Whether diesel and DEF come first */
  trucks?: boolean;
  /** Records that the station sells a fuel that only some stations have, such as DEF */
  onSells?: (facility: Facility) => Promise<unknown>;
  /** Whether the person has a Nostr account to post to */
  canShare: boolean;
  /** Who the person is, for getting passes */
  identity?: Identity | null;
  /** Queue the report and try to send it. `shared` says whether it was posted, when that was asked for. */
  onSubmit: (draft: ReportDraft) => Promise<{ sent: number; left: number; shared?: boolean | null }>;
  onClose: () => void;
  now: () => number;
  /** Shown once the report is sent, with the station's name if it was on a receipt */
  after?: (receiptName: string | null) => ReactNode;
  scan?: (photo: Blob) => Promise<Scanned>;
  /** A photo that was read before the station was known */
  scanned?: Scanned | null;
  /** How the app chose the station, if it did: from where that photo was taken, or because the person is there */
  found?: 'photo' | 'here' | null;
  /** Choose another station than the one the app chose */
  onOtherStation?: () => void;
  /** Whether the login in front of the server has ended, so reports wait until the person logs in again */
  loginEnded?: boolean;
  /** Asks the server, after a report was sent, whether points and rewards are paused for more stations today */
  isAtLimit?: () => Promise<boolean>;
}

interface Field {
  text: string;
  cash: boolean;
  /** The photo the price came from. Gone once someone changes the price. */
  from?: { evidence: PriceEvidence; seenAt: number; sure: boolean } | undefined;
}

/** A price on a photo, in mills, and when it was seen */
interface Seen {
  mills: number;
  seenAt: number;
}

/** What a driver may need told about a fuel they are asked to price */
const ABOUT: Partial<Record<Fuel, ReactNode>> = {
  taxfree_diesel: <>Off-road diesel is dyed red and sold without road tax, for farm equipment and machines that stay off public roads. <a href="https://www.irs.gov/publications/p510" target="_blank" rel="noopener noreferrer">The IRS rules</a></>,
  propane: <>Propane: the price per gallon when they fill your tank. A tank exchange has no price here.</>,
  ethanol_free: <>Ethanol-free: gasoline without ethanol, for boats, small engines and older cars.</>,
};

/** The same, where it differs by country */
const ABOUT_IN: Partial<Record<Country, typeof ABOUT>> = {
  CA: {
    taxfree_diesel: <>Off-road diesel is dyed and sold without road tax, for farm equipment and machines that stay off public roads.</>,
    propane: <>Propane: the price per litre when they fill your tank. A tank exchange has no price here.</>,
  },
};

interface Paid extends Seen {
  fuel: Fuel;
  /** Whether something such as a discount explains a difference from the pump. Null until answered. */
  explained: boolean | null;
}

export function ReportForm({ station, selectedFuel, trucks = false, onSells = async () => {}, canShare, identity = null, onSubmit, onClose, now, after, scan, scanned: early = null, found = null, onOtherStation, loginEnded = false, isAtLimit = async () => false }: Props) {
  const country = countryOf(station);
  const { finalNine } = COUNTRIES[country];
  /** Photos are read as US signs, pumps and receipts show prices, so elsewhere prices are typed. */
  const readsPhotos = country === 'US';
  const about = { ...ABOUT, ...ABOUT_IN[country] };
  const [fields, setFields] = useState<Partial<Record<Fuel, Field>>>({});
  const [errors, setErrors] = useState<Partial<Record<Fuel | 'form', string>>>({});
  /** Fuels such as DEF that this person just said the station sells */
  const [sold, setSold] = useState<readonly Fuel[]>([]);
  const known = shownPrices(station);
  const priced = (fuel: Fuel) => known.some((p) => p.fuel === fuel && p.freshness !== 'expired');
  /** Whether a price for this fuel may be asked for. DEF and off-road diesel only where the station sells them. */
  const sells = (fuel: Fuel) => isSold(station, fuel) || priced(fuel) || sold.includes(fuel);
  // Shown from the start when the station is known to sell them.
  const [extras, setExtras] = useState<readonly Fuel[]>(() =>
    EXTRA_FUELS.filter((fuel) => isSold(station, fuel) || priced(fuel)),
  );
  /** A price from a photo for a fuel the station is not known to sell, waiting for the person to say whether it does */
  const [unsure, setUnsure] = useState<{ fuel: Fuel; mills: number; from: NonNullable<Field['from']>; cash: boolean } | null>(null);
  const [share, setShare] = useState(() => loadSetting('share') === 'yes');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [atLimit, setAtLimit] = useState(false);
  const [awayM, setAwayM] = useState(0);
  const [shown, setShown] = useState<Partial<Record<Fuel, Seen>>>({});
  /** What the last pump or sign photo filled in, to tell when the driver changed it */
  const [filled, setFilled] = useState<Partial<Record<Fuel, number>>>({});
  const [paid, setPaid] = useState<Paid | null>(null);
  const [receiptName, setReceiptName] = useState<string | null>(null);
  const [otherStreet, setOtherStreet] = useState<string | null>(null);
  const { driving } = useTrail();
  const [first, setFirst] = useState<string | null>(null);
  const id = useId();
  useEffect(() => { if (early && readsPhotos) setFirst(takeIn(early)); }, []);
  /** Prices the driver typed over what the last photo said. The pump or sign was likely read wrong. */
  const corrected = Object.entries(filled).flatMap(([fuel, read]) => {
    const field = fields[fuel as Fuel];
    const typed = field && !field.from ? readPriceInput(field.text, country) : null;
    return typed !== null && Math.floor(typed / 10) !== Math.floor(read / 10) ? [{ fuel: fuel as Fuel, mills: typed }] : [];
  });
  const pumpSaid = paid ? shown[paid.fuel] : undefined;
  const differs = paid !== null && pumpSaid !== undefined && !sameMills(paid.mills, pumpSaid.mills, country);

  useEffect(() => {
    let current = true;
    currentPosition().then(
      (here) => { if (current) setAwayM(distanceM(here, [station.lon, station.lat])); },
      () => {}, // without a position there is nothing to compare
    );
    return () => { current = false; };
  }, [station.lon, station.lat]);

  const change = (fuel: Fuel, part: Partial<Field>) => {
    setFields((f) => ({ ...f, [fuel]: { text: '', cash: false, ...f[fuel], ...part, ...('text' in part && { from: part.from }) } }));
    setErrors((e) => ({ ...e, [fuel]: undefined, form: undefined }));
  };

  const fill = (fuel: Fuel, mills: number, from: NonNullable<Field['from']>, cash = false) => {
    if (!sells(fuel)) return setUnsure({ fuel, mills, from, cash });
    if (EXTRA_FUELS.includes(fuel)) setExtras((e) => (e.includes(fuel) ? e : [...e, fuel]));
    change(fuel, { text: formatPriceInput(formatMills(mills), country), from, cash });
  };

  /** Say that the station sells a fuel such as DEF, and ask for its price. */
  function markSold(fuel: Fuel) {
    setSold((s) => [...s, fuel]);
    setExtras((e) => (e.includes(fuel) ? e : [...e, fuel]));
    const facility = facilityOf(fuel);
    if (facility) onSells(facility).catch(() => {}); // the price still counts without it
  }

  /** Whether a price is near what this fuel costs here. A digit that was misread usually makes it far off. */
  const isUsual = (fuel: Fuel, mills: number) => {
    const known = station.estimate[fuel] ?? station.prices.find((p) => p.fuel === fuel && p.freshness !== 'expired')?.mills;
    return known === undefined || Math.abs(mills - known) <= UNUSUAL * known;
  };

  /**
   * A price read from a photo. When it is so far from what this fuel costs here that it could not be accepted, such as
   * 9.799 for diesel at about 4.00, it is most likely one digit misread, here a dim 4 read as a 9. Then the likeliest
   * digit that makes it a usual price is taken instead. The driver checks it either way.
   */
  const usualReading = (fuel: Fuel, mills: number, digits?: number): { mills: number; usual: boolean } => {
    if (isUsual(fuel, mills)) return { mills, usual: true };
    const known = station.estimate[fuel] ?? station.prices.find((p) => p.fuel === fuel && p.freshness !== 'expired')?.mills ?? null;
    const [low, high] = priceBand(known, country);
    if (mills >= low && mills <= high) return { mills, usual: false };
    const instead = likelyInstead(mills, (m) => isUsual(fuel, m), digits);
    return { mills: instead ?? mills, usual: false };
  };

  function takeIn(scanned: Scanned): string {
    if (scanned.kind === 'nothing') return 'No prices found in this photo. Try again closer up, or type them.';
    const name = scanned.kind === 'receipt' ? scanned.receipt.name : null;
    if (name) setReceiptName(name);
    const when = whenSeen(scanned, now());
    if ('problem' in when) return when.problem;
    const seenAt = when.at;
    const age = now() - seenAt >= 1800 ? ` They are from ${formatAge(seenAt, now())}.` : '';

    if (scanned.kind === 'pump' || scanned.kind === 'sign') setFilled({});
    if (scanned.kind === 'sign') {
      const read = scanned.prices.filter((p) => p.payment === 'credit' || !scanned.prices.some((q) => q.fuel === p.fuel && q.payment === 'credit'));
      for (const { fuel, mills, sure, payment } of read) {
        // A sign is read from further away, so it does not replace what a pump or a receipt says.
        const has = fields[fuel]?.from?.evidence;
        const best = usualReading(fuel, mills, 3);
        if (has !== 'receipt' && has !== 'photo') {
          fill(fuel, best.mills, { evidence: 'sign', seenAt, sure: sure && best.usual }, payment === 'cash');
          setFilled((f) => ({ ...f, [fuel]: best.mills }));
        }
      }
      return `Read ${read.length} ${read.length === 1 ? 'price' : 'prices'} from the sign. Check ${read.length === 1 ? 'it' : 'them'} before you send.${age}`;
    }
    if (scanned.kind === 'pump') {
      const prices = scanned.prices.map((p) => ({ ...p, ...usualReading(p.fuel, p.mills) }));
      setShown((s) => ({ ...s, ...Object.fromEntries(prices.map((p) => [p.fuel, { mills: p.mills, seenAt }])) }));
      for (const { fuel, mills, sure, usual } of prices) {
        // What was paid counts for more than what the pump showed.
        if (paid?.fuel !== fuel || paid.explained) {
          fill(fuel, mills, { evidence: 'photo', seenAt, sure: sure && usual });
          setFilled((f) => ({ ...f, [fuel]: mills }));
        }
      }
      const count = scanned.prices.length;
      return `Read ${count} ${count === 1 ? 'price' : 'prices'} from the pump. Check ${count === 1 ? 'it' : 'them'} before you send.${age}`;
    }

    const { fuel, mills, adds, payment, discount, street } = scanned.receipt;
    if (street) {
      findAddress(station).then(
        (address) => setOtherStreet(address && sameStreet(street, address) === false ? street : null),
        () => {}, // nothing to compare with
      );
    }
    if (fuel === null || mills === null) return 'This receipt does not say which fuel the price is for. Type the price instead.';
    if (discount) return `This receipt has a discount on it. Enter the price that the pump showed for ${FUEL_NAMES[fuel]}.`;
    setPaid({ fuel, mills, seenAt, explained: null });
    fill(fuel, mills, { evidence: 'receipt', seenAt, sure: adds }, payment === 'cash');
    return `Read the price of ${FUEL_NAMES[fuel]} from your receipt. Check it before you send.${age.replace('They are', 'It is')}`;
  }

  /** Whether something explains why the price paid is not the one on the pump. If so, the pump is right. */
  function explain(explained: boolean) {
    if (!paid || !pumpSaid) return;
    setPaid({ ...paid, explained });
    const price = explained ? pumpSaid : paid;
    fill(paid.fuel, price.mills, { evidence: explained ? 'photo' : 'receipt', seenAt: price.seenAt, sure: true }, fields[paid.fuel]?.cash);
    setErrors((e) => ({ ...e, form: undefined }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const prices: PriceLine[] = [];
    const found: typeof errors = {};
    let observedAt = now();
    for (const fuel of fuelOrder(trucks)) {
      const field = fields[fuel];
      if (!field?.text.trim()) continue;
      const check = validatePriceInput(field.text, station.estimate[fuel] ?? null, country);
      if (!check.ok) {
        found[fuel] = check.message;
        continue;
      }
      const onPump = field.from?.evidence === 'receipt' ? shown[fuel] : undefined;
      prices.push({
        fuel, mills: check.mills, payment: field.cash ? 'cash' : 'credit',
        ...(field.from && { evidence: field.from.evidence }),
        ...(onPump && { pumpMills: onPump.mills }),
      });
      // One report has one time. The oldest never makes a price look newer than it is.
      observedAt = Math.min(observedAt, field.from?.seenAt ?? observedAt);
    }
    if (differs && paid.explained === null && fields[paid.fuel]?.from?.evidence === 'receipt') found.form = 'Answer the question about your receipt first.';
    if (prices.length === 0 && Object.keys(found).length === 0) found.form = 'Enter at least one price.';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      if (canShare) saveSetting('share', share ? 'yes' : 'no');
      const { left, shared } = await onSubmit({
        localId: crypto.randomUUID(), stationId: station.id, stationName: station.name, lat: station.lat, lon: station.lon, ...(country !== 'US' && { country }),
        observedAt, prices, share: canShare && share && !anonymous, ...(anonymous && { anonymous }),
      });
      if (left === 0 && !anonymous) isAtLimit().then(setAtLimit, () => {}); // the report counts whether or not this is known
      if (left === 0 && anonymous) setResult('Sent without your name. Thanks for reporting.');
      else if (left === 0 && shared) setResult('Sent, and posted to your Nostr feed. Thanks for reporting.');
      else if (left === 0 && shared === false) setResult('Sent. Thanks for reporting. It could not be posted to your Nostr feed.');
      else if (left === 0) setResult('Sent. Thanks for reporting.');
      else if (loginEnded) setResult('Saved. It will send once you log in again.');
      else if (!navigator.onLine) setResult('Saved. It will send when you are back online.');
      else setResult('Saved. It will send when the server answers.');
    } catch {
      setErrors({ form: 'This browser could not save the report. Check that site storage is allowed.' });
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="stack">
        <p role="status" className="result">{result}</p>
        {atLimit && (
          <p role="status" className="notice">
            You've reported {EARNING_STATIONS} different stations in the last 24 hours. Thank you! Prices from more stations still show on the map, but
            points and rewards for them pause until the first of those {EARNING_STATIONS} is a day old.
          </p>
        )}
        {loginEnded && <button type="button" className="button" onClick={signInAgain}>Log in again</button>}
        {after?.(receiptName)}
        <button type="button" className="button" onClick={onClose}>Done</button>
      </div>
    );
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {loginEnded && (
        <div className="warning" role="alert">
          <p>Your login has ended. Log in again before you fill this in, or the report waits until you do.</p>
          <button type="button" className="link" onClick={signInAgain}>Log in again</button>
        </div>
      )}
      {found && (
        <p className="notice">
          {found === 'here' ? 'You are at this station, so the app chose it.' : 'The app chose this station from where the photo was taken.'}{' '}
          {onOtherStation ? <button type="button" className="link" onClick={onOtherStation}>Choose another station</button> : 'If it is another one, cancel and choose it.'}
        </p>
      )}
      {awayM > FAR_M && !early && <p className="warning" role="status">Is this the right station? You are {formatDistance(awayM, country)} away.</p>}
      {otherStreet && <p className="warning" role="status">Is this the right station? Your receipt says {otherStreet}.</p>}
      {early && !readsPhotos && <p className="notice">The app reads photos only for stations in the United States. Type the prices you saw.</p>}
      {readsPhotos && <ScanPhoto key={first} corrected={corrected} hint="Of the pump, your receipt, or one after the other. Photos are read on this device, and sent only if you choose to." driving={driving} first={first} onScanned={takeIn} scan={scan} />}
      {differs && (
        <section className="claim" aria-label="Receipt and pump differ">
          <p>The pump showed <Price mills={pumpSaid.mills} country={country} /> for {FUEL_NAMES[paid.fuel]}, but your receipt says <Price mills={paid.mills} country={country} />. Is there a reason, such as a discount, rewards or a cash price?</p>
          <div className="actions">
            <button type="button" className="button secondary" aria-pressed={paid.explained === true} onClick={() => explain(true)}>Yes</button>
            <button type="button" className="button secondary" aria-pressed={paid.explained === false} onClick={() => explain(false)}>No</button>
          </div>
          {paid.explained !== null && <p role="status">{paid.explained ? 'The price on the pump will be sent.' : 'The price you paid will be sent, and others will be warned about this pump.'}</p>}
        </section>
      )}
      <p className="muted">Fill in the prices you can see. Leave the rest empty.</p>
      {fuelOrder(trucks).filter((fuel) => (EXTRA_FUELS.includes(fuel) ? extras.includes(fuel) : sells(fuel))).map((fuel) => {
        const field = fields[fuel] ?? { text: '', cash: false };
        const error = errors[fuel];
        const current = known.find((p) => p.fuel === fuel && p.payment === (field.cash ? 'cash' : 'credit'));
        const typed = readPriceInput(field.text, country);
        const wrongPump = station.pumps.find((p) => p.fuel === fuel && typed !== null && field.from?.evidence !== 'receipt' && sameMills(typed, p.pumpMills, country));
        return (
          <div className="price-field" key={fuel}>
            <label htmlFor={`${id}-${fuel}`}>{FUEL_NAMES[fuel]}{!finalNine && <span className="visually-hidden">, cents a litre</span>}</label>
            <div className={finalNine ? 'pump-price' : 'pump-price cents'}>
              {finalNine && <span aria-hidden="true">$</span>}
              <input
                id={`${id}-${fuel}`}
                value={field.text}
                onChange={(e) => change(fuel, { text: formatPriceInput(e.target.value, country) })}
                inputMode="numeric"
                autoComplete="off"
                placeholder={finalNine ? '-.--' : '---.-'}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-${fuel}-error` : undefined}
              />
              {finalNine ? <sup aria-hidden="true">9</sup> : <span aria-hidden="true">¢/L</span>}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={field.cash}
                onChange={(e) => change(fuel, { cash: e.target.checked })}
                aria-label={`${FUEL_NAMES[fuel]} is a cash price`}
              />
              Cash
            </label>
            {current && current.freshness !== 'expired' && !field.text && (
              <button type="button" className="link hint" onClick={() => change(fuel, { text: formatPriceInput(formatMills(current.mills), country) })}>
                Still <Price mills={current.mills} country={country} /> ({current.official ? `official, ${officialTime(current.official.date, now())}` : `seen ${formatAge(current.observedAt, now())}`})
              </button>
            )}
            {field.from && !field.from.sure && <p className="hint">This was hard to read. Check it.</p>}
            {wrongPump && <p className="hint">A pump here showed this but charged <Price mills={wrongPump.paidMills} country={country} />. Check the sign.</p>}
            {error && <p className="error hint" id={`${id}-${fuel}-error`}>{error}</p>}
          </div>
        );
      })}
      {unsure && (
        <section className="claim" aria-label="Is it sold here?">
          <p>This photo shows {fuelWord(unsure.fuel)}. Does this station sell it?</p>
          <div className="actions">
            <button type="button" className="button secondary" onClick={() => { const { fuel, mills, from, cash } = unsure; setUnsure(null); markSold(fuel); change(fuel, { text: formatPriceInput(formatMills(mills), country), from, cash }); }}>Yes</button>
            <button type="button" className="button secondary" onClick={() => setUnsure(null)}>No</button>
          </div>
        </section>
      )}
      {extras.filter((fuel) => about[fuel]).map((fuel) => <p className="hint" key={fuel}>{about[fuel]}</p>)}
      {EXTRA_FUELS.some((fuel) => !extras.includes(fuel) && sells(fuel)) && (
        <div className="add-fuel">
          <span>Add fuel type</span>
          {EXTRA_FUELS.filter((fuel) => !extras.includes(fuel) && sells(fuel)).map((fuel) => (
            <button type="button" className="chip" key={fuel} aria-label={`Add ${FUEL_NAMES[fuel]}`} onClick={() => setExtras((e) => [...e, fuel])}>
              {FUEL_NAMES[fuel]}
            </button>
          ))}
        </div>
      )}
      {EXTRA_FUELS.some((fuel) => !sells(fuel)) && (
        <div className="add-fuel">
          <span>Also sold here?</span>
          {EXTRA_FUELS.filter((fuel) => !sells(fuel)).map((fuel) => (
            <button type="button" className="chip" key={fuel} onClick={() => markSold(fuel)}>It sells {fuelWord(fuel)}</button>
          ))}
        </div>
      )}
      {identity && <Anonymously identity={identity} checked={anonymous} onChange={setAnonymous} now={now} />}
      {canShare && !anonymous && (
        <div>
          <label className="check">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            Also post this to my Nostr feed
          </label>
          <p className="muted">Everyone can see which station it was, and when.</p>
        </div>
      )}
      {errors.form && <p className="error" role="alert">{errors.form}</p>}
      <button type="submit" className="button" disabled={busy}>Report prices</button>
    </form>
  );
}
