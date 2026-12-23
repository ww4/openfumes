import { countryOf } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { useState, type ReactNode } from 'react';
import { formatClearance } from '../format.js';
import { directionsUrl } from '../position.js';
import { FACILITY_LOOKS, FacilityIcon, facilityOrder, listName } from './facilities.js';
import { readHours } from './hours.js';

interface Props {
  station: StationView;
  /** Puts what trucks need first */
  trucks?: boolean;
  /** A page the sheet links to already, so that it is not here again */
  linked?: string | undefined;
  /**
   * The editor, when this person can send answers. `done` closes it, with a note on how it went. With `confirm`, it opens
   * to confirm a truck stop that a chain's store list has.
   */
  editor?: ((done: (note: string | null) => void, confirm: boolean) => ReactNode) | undefined;
}

/** What a station has besides gas, and how to reach it, in a box with a pencil for correcting it. */
export function StationFacts({ station, trucks = false, linked, editor }: Props) {
  const { id, name, facilities = {}, facilitySuggestions = [], truckPumps, clearanceIn, phone, hours, chain, trucksFrom, unconfirmed } = station;
  const [editing, setEditing] = useState<false | 'edit' | 'confirm'>(false);
  const inOsm = id.startsWith('osm:');
  const osmUrl = `https://www.openstreetmap.org/${id.slice('osm:'.length)}`;
  // A truck stop is "from the list" until drivers or the map say so themselves.
  const fromList = chain && (unconfirmed === true || trucksFrom === 'chain') ? listName(chain.name) : null;
  const [note, setNote] = useState<string | null>(null);
  const facts = facilityOrder(trucks).flatMap((facility) => {
    // The price list shows the usual fuels. Here it only matters that one is missing.
    if (['regular', 'midgrade', 'premium', 'diesel'].includes(facility) && facilities[facility] !== false) return [];
    const known = facilities[facility];
    // Shown at once, like a new price is, and marked as the word of one driver.
    const has = known ?? facilitySuggestions.find((s) => s.facility === facility)?.has;
    return has === undefined ? [] : [{ facility, has, sure: known !== undefined, from: facility === 'trucks' && trucksFrom === 'chain' ? fromList : null }];
  });
  const open = hours && hours !== '24/7' ? readHours(hours) : null;
  const known = facts.length > 0 || clearanceIn !== undefined || open !== null || phone !== undefined;
  if (!known && !editor) return null;
  return (
    <section className="facts" aria-label="At this station">
      <div className="facts-head">
        <h3>At this station</h3>
        {editor && (
          <button type="button" className="pencil" aria-label="Add or correct what is here" aria-expanded={editing !== false} onClick={() => { setEditing(editing ? false : 'edit'); setNote(null); }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg>
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
      {fromList && !editing && !note && (
        <p className="chain-note">
          {unconfirmed ? <><strong>Unconfirmed truck stop.</strong> It's on {fromList}, but not on OpenStreetMap yet.</> : <>Truck stop info from {fromList}.</>}
          {editor && <> Been here? <button type="button" className="link" onClick={() => setEditing('confirm')}>Confirm it</button></>}
          {chain?.url && chain.url !== linked && <>{' · '}<a href={chain.url} target="_blank" rel="noopener noreferrer">Store page</a></>}
        </p>
      )}
      {editing && editor ? editor((said) => { setEditing(false); setNote(said); }, editing === 'confirm') : (
        <>
          {facts.length > 0 ? (
            <ul>
              {facts.map(({ facility, has, sure, from }) => (
                <li key={facility} className={has ? 'yes' : 'no'}>
                  <FacilityIcon facility={facility} />
                  <span>{has ? FACILITY_LOOKS[facility].yes : FACILITY_LOOKS[facility].no}{!sure && <small>One driver says</small>}{from && <small>From {from}</small>}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nobody has said what is here yet. Tap the pencil if you know.</p>
          )}
          {clearanceIn !== undefined && <p>{truckPumps ? 'Truck pump' : 'Pump'} clearance {formatClearance(clearanceIn, countryOf(station))}</p>}
          {truckPumps && (
            <p>
              The truck pumps are apart from the car pumps. <a href={directionsUrl(truckPumps.lat, truckPumps.lon, `${name} truck pumps`)}>Directions to the truck pumps</a>
            </p>
          )}
          {open && <p>{open.map((line) => <span className="line" key={line}>{line}</span>)}</p>}
          {phone && <p><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{formatPhone(phone)}</a></p>}
          {inOsm ? (
            <p className="muted">
              From drivers{fromList && <>, {fromList}</>} and OpenStreetMap, the free map that anyone can edit. Where the map is wrong, you can correct it
              there, or ask the person who changed it.{' '}
              <a href={osmUrl} target="_blank" rel="noopener noreferrer">This station on OpenStreetMap</a>
              {' · '}
              <a href={`${osmUrl}/history`} target="_blank" rel="noopener noreferrer">Who changed it</a>
            </p>
          ) : (
            <p className="muted">
              From drivers{chain && <> and {listName(chain.name)}</>}, as <a href="https://www.alltheplaces.xyz" target="_blank" rel="noopener noreferrer">All The Places</a> collects
              it. When drivers confirm it, we look at it on aerial photos before it goes on OpenStreetMap.
            </p>
          )}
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
