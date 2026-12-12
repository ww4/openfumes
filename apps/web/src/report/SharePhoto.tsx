import { useEffect, useState } from 'react';
import { sendScanPhoto, type ScanReport } from '../api/client.js';
import { redraw } from '../scan/redraw.js';

interface Props {
  photo: Blob;
  about: ScanReport;
  /** Called once the person sent the photo or said no */
  onDone: () => void;
  /** Draws the photo again without what is written about it, such as where it was taken. Replaced in tests. */
  clean?: (photo: Blob) => Promise<Blob>;
  send?: typeof sendScanPhoto;
}

/**
 * Offered during the beta when a photo was not read well. Nothing leaves the device unless the person says so, and
 * then only the picture itself, drawn again so that where and when it was taken is left out.
 */
export function SharePhoto({ photo, about, onDone, clean = redraw, send = sendScanPhoto }: Props) {
  const [state, setState] = useState<'asking' | 'sending' | 'sent' | 'failed'>('asking');
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function share() {
    setState('sending');
    try {
      await send(await clean(photo), about);
      setState('sent');
      onDone();
    } catch (error) {
      console.warn('A photo could not be sent:', error);
      setState('failed');
    }
  }

  if (state === 'sent') return <p className="notice" role="status">Photo sent. Thank you, it helps the app read the next one.</p>;
  return (
    <section className="share-photo" aria-label="Send this photo to improve the reader">
      <p><strong>{about.why === 'changed' ? 'The app read this photo wrong.' : 'The app had trouble with this photo.'}</strong> Will you send it to us? Photos like this one are how the reader gets better at pumps and signs, during the beta.</p>
      {preview && <img className="share-preview" src={preview} alt="The photo that would be sent" />}
      <p className="muted">
        Only the picture goes, with what the app read{about.typed.length > 0 ? ' and the prices you typed' : ''}. Not where or when it was
        taken, not your account. The people who run OpenFumes look at it, and it is deleted after 90 days. Please do not send a receipt
        or anything with a face or a licence plate you would rather keep private.
      </p>
      {state === 'failed' && <p className="error" role="alert">That was not sent. Try again when you are online.</p>}
      <div className="actions">
        <button type="button" className="button secondary" disabled={state === 'sending'} onClick={() => void share()}>{state === 'sending' ? 'Sending…' : 'Send photo'}</button>
        <button type="button" className="button secondary" disabled={state === 'sending'} onClick={onDone}>No thanks</button>
      </div>
    </section>
  );
}
