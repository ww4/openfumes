import { useEffect, useState, type ChangeEvent } from 'react';
import { scanPhoto, stopScanning } from '../scan/scan.js';
import type { Scanned } from '../scan/understand.js';
import { loadSetting, saveSetting } from '../settings.js';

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
}

const PASSENGER_MS = 3_600_000;
let passengerUntil = 0;

/** Reads prices from a photo. The photo is not kept or sent. Never offers the camera to someone who may be driving. */
export function ScanPhoto({ hint, driving, onScanned, first = null, scan = scanPhoto }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(first);
  const [passenger, setPassenger] = useState(() => Date.now() < passengerUntil);
  const [isFirst] = useState(() => loadSetting('scanned') === null);
  useEffect(() => stopScanning, []);

  async function read(e: ChangeEvent<HTMLInputElement>, snapped: boolean) {
    const photo = e.target.files?.[0];
    e.target.value = ''; // so the same photo can be chosen again
    if (!photo) return;
    const snappedAt = snapped ? Date.now() : null;
    setBusy(true);
    setMessage(isFirst ? 'Reading the photo… The first time, this downloads about 10 MB.' : 'Reading the photo…');
    try {
      const scanned = await scan(photo);
      saveSetting('scanned', 'yes');
      setMessage(await onScanned(scanned, snappedAt));
    } catch (error) {
      console.warn('A photo could not be read:', error);
      setMessage(navigator.onLine ? 'This photo could not be read here. Type the prices instead.' : 'Reading photos needs a connection the first time. Type the prices instead.');
    } finally {
      setBusy(false);
    }
  }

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
    </section>
  );
}
