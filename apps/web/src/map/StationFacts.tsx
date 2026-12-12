import type { StationView } from '@openfumes/scorer/views';
import { useState, type ReactNode } from 'react';
import { formatClearance } from '../format.js';
import { directionsUrl } from '../position.js';
import { FACILITY_LOOKS, FacilityIcon, facilityOrder } from './facilities.js';
import { readHours } from './hours.js';

interface Props {
  station: StationView;
  /** Puts what trucks need first */
  trucks?: boolean;
  /** The editor, when this person can send answers. `done` closes it, with a note on how it went. */
  editor?: ((done: (note: string | null) => void) => ReactNode) | undefined;
}

/** What a station has besides gas, and how to reach it, in a box with a pencil for correcting it. */
export function StationFacts({ station, trucks = false, editor }: Props) {
  const { id, name, facilities = {}, facilitySuggestions = [], truckPumps, clearanceIn, phone, hours } = station;
  const [editing, setEditing] = useState(false);
  const osmUrl = `https://www.openstreetmap.org/${id.slice('osm:'.length)}`;
  const [note, setNote] = useState<string | null>(null);
  const facts = facilityOrder(trucks).flatMap((facility) => {
    // The price list shows the usual fuels. Here it only matters that one is missing.
    if (['regular', 'midgrade', 'premium', 'diesel'].includes(facility) && facilities[facility] !== false) return [];
    const known = facilities[facility];
    // Shown at once, like a new price is, and marked as the word of one driver.
    const has = known ?? facilitySuggestions.find((s) => s.facility === facility)?.has;
    return has === undefined ? [] : [{ facility, has, sure: known !== undefined }];
  });
  const open = hours && hours !== '24/7' ? readHours(hours) : null;
  const known = facts.length > 0 || clearanceIn !== undefined || open !== null || phone !== undefined;
  if (!known && !editor) return null;
  return (
    <section className="facts" aria-label="At this station">
      <div className="facts-head">
        <h3>At this station</h3>
        {editor && (
          <button type="button" className="pencil" aria-label="Add or correct what is here" aria-expanded={editing} onClick={() => { setEditing(!editing); setNote(null); }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg>
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
      {editing && editor ? editor((said) => { setEditing(false); setNote(said); }) : (
        <>
          {facts.length > 0 ? (
            <ul>
              {facts.map(({ facility, has, sure }) => (
                <li key={facility} className={has ? 'yes' : 'no'}>
                  <FacilityIcon facility={facility} />
                  <span>{has ? FACILITY_LOOKS[facility].yes : FACILITY_LOOKS[facility].no}{!sure && <small>One driver says</small>}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nobody has said what is here yet. Tap the pencil if you know.</p>
          )}
          {clearanceIn !== undefined && <p>{truckPumps ? 'Truck pump' : 'Pump'} clearance {formatClearance(clearanceIn)}</p>}
          {truckPumps && (
            <p>
              The truck pumps are apart from the car pumps. <a href={directionsUrl(truckPumps.lat, truckPumps.lon, `${name} truck pumps`)}>Directions to the truck pumps</a>
            </p>
          )}
          {open && <p>{open.map((line) => <span className="line" key={line}>{line}</span>)}</p>}
          {phone && <p><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{formatPhone(phone)}</a></p>}
          <p className="muted">
            From drivers and OpenStreetMap, the free map that anyone can edit. Where the map is wrong, you can correct it
            there, or ask the person who changed it.{' '}
            <a href={osmUrl} target="_blank" rel="noopener noreferrer">This station on OpenStreetMap</a>
            {' · '}
            <a href={`${osmUrl}/history`} target="_blank" rel="noopener noreferrer">Who changed it</a>
          </p>
        </>
      )}
    </section>
  );
}

/** The way Americans write a phone number, or as it was when it is not an American one. */
export function formatPhone(phone: string): string {
  const [, area, exchange, line] = /^1?(\d{3})(\d{3})(\d{4})$/.exec(phone.replace(/\D/g, '')) ?? [];
  return area ? `(${area}) ${exchange}-${line}` : phone;
}
