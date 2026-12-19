import type { Fuel } from '@openfumes/protocol';
import { useEffect, useState, type ChangeEvent } from 'react';
import type { ScanReport } from '../api/client.js';
import { config } from '../config.js';
import { scanPhoto, stopScanning, warmScanner } from '../scan/scan.js';
import type { Scanned } from '../scan/understand.js';
import { loadSetting, saveSetting } from '../settings.js';
import { SharePhoto } from './SharePhoto.js';

interface Props {
  /** What photos to take */
  hint: string;
  /** Whether the device is moving as fast as a car */
  driving: boolean;
  /**
   * Take in what a photo shows, and say what came of it. `snappedAt` is when the camera handed it over, in Unix
   * milliseconds, or null for a photo that was there already.
   */
  onScanned: (scanned: Scanned, snappedAt: number | null) => string | Promise<string>;
  /** What to say before a photo is taken, when there is something to say already */
  first?: string | null;
  scan?: ((photo: Blob) => Promise<Scanned>) | undefined;
  /** Prices the driver typed in place of what the last photo said, when they differ */
  corrected?: readonly { fuel: Fuel; mills: number }[];
  /** Replaces the offer to send a photo, in tests */
  share?: typeof SharePhoto;
}

/** Why a photo was read badly, if it was. A receipt is never offered: it shows card details. */
export function trouble(scanned: Scanned | null, corrected: readonly unknown[]): ScanReport['why'] | null {
  if (scanned === null) return 'unreadable';
  if (scanned.kind === 'receipt') return null;
  if (scanned.kind === 'nothing') return 'nothing';
  if (corrected.length > 0) return 'changed';
  if (scanned.kind === 'pump' && (scanned.missing ?? 0) > 0) return 'missed';
  return scanned.prices.some((p) => !p.sure) ? 'unsure' : null;
}

const PASSENGER_MS = 3_600_000;
let passengerUntil = 0;

/**
 * Reads prices from a photo. Never offers the camera to someone who may be driving. The photo stays on the device,
 * unless it was read badly and the person chooses to send it, during the beta.
 */
export function ScanPhoto({ hint, driving, onScanned, first = null, scan = scanPhoto, corrected = [], share: Share = SharePhoto }: Props) {
  const [busy, setBusy] = useState(false);
  /** The last photo and what was read from it, or null when it could not be read at all. Gone once answered. */
  const [last, setLast] = useState<{ photo: Blob; scanned: Scanned | null; error?: string } | null>(null);
  const [message, setMessage] = useState<string | null>(first);
  const [passenger, setPassenger] = useState(() => Date.now() < passengerUntil);
  const [isFirst] = useState(() => loadSetting('scanned') === null);
  useEffect(() => {
    // Only once the reader's files were downloaded for an earlier photo: warming up must not spend someone's data.
    if (!isFirst && scan === scanPhoto) warmScanner();
    return stopScanning;
  }, []);

  async function read(e: ChangeEvent<HTMLInputElement>, snapped: boolean) {
    const photo = e.target.files?.[0];
    e.target.value = ''; // so the same photo can be chosen again
    if (!photo) return;
    const snappedAt = snapped ? Date.now() : null;
    setBusy(true);
    setLast(null);
    setMessage(isFirst ? 'Reading the photo… The first time, this downloads about 10 MB.' : 'Reading the photo…');
    try {
      const scanned = await scan(photo);
      saveSetting('scanned', 'yes');
      setLast({ photo, scanned });
      setMessage(await onScanned(scanned, snappedAt));
    } catch (error) {
      console.warn('A photo could not be read:', error);
      setLast({ photo, scanned: null, error: String(error).slice(0, 200) });
      setMessage(navigator.onLine ? 'This photo could not be read here. Type the prices instead.' : 'Reading photos needs a connection the first time. Type the prices instead.');
    } finally {
      setBusy(false);
    }
  }

  const why = config.scanPhotos && last && !busy ? trouble(last.scanned, corrected) : null;
  const offer: ScanReport | null = why && last ? {
    kind: last.scanned === null ? 'unreadable' : last.scanned.kind === 'receipt' ? 'nothing' : last.scanned.kind,
    why,
    read: last.scanned && 'prices' in last.scanned ? last.scanned.prices.map(({ fuel, mills }) => ({ fuel, mills })) : [],
    typed: corrected.map(({ fuel, mills }) => ({ fuel, mills })),
    ...(last.error && { error: last.error }),
  } : null;

  if (driving && !passenger && !busy) {
    return (
      <section className="scan" aria-label="Read prices from a photo">
        <p className="warning" role="status">You seem to be moving. If you are driving, report at your next stop.</p>
        <button type="button" className="link" onClick={() => { passengerUntil = Date.now() + PASSENGER_MS; setPassenger(true); }}>I am a passenger</button>
      </section>
    );
  }
  return (
    <section className="scan" aria-label="Read prices from a photo">
      <div className="actions">
        <label className="button secondary file">
          Take a photo
          <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={(e) => void read(e, true)} />
        </label>
        <label className="button secondary file">
          Choose a photo
          <input type="file" accept="image/*" disabled={busy} onChange={(e) => void read(e, false)} />
        </label>
      </div>
      <p className={message ? 'notice' : 'muted'} role="status">{message ?? hint}</p>
      {offer && last && <Share photo={last.photo} about={offer} onDone={() => setLast(null)} />}
    </section>
  );
}
