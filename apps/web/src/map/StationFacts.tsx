import { FACILITIES } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import type { ReactNode } from 'react';
import { formatClearance } from '../format.js';
import { directionsUrl } from '../position.js';
import { FACILITY_LOOKS, FacilityIcon } from './facilities.js';
import { readHours } from './hours.js';

/** What a station has besides gas, and how to reach it. `children` is for correcting it. */
export function StationFacts({ station, children }: { station: StationView; children?: ReactNode }) {
  const { id, name, facilities = {}, facilitySuggestions = [], truckPumps, clearanceIn, phone, hours } = station;
  const facts = FACILITIES.flatMap((facility) => {
    // The price list says whether there is diesel. Here it only matters that there is none.
    if (facility === 'diesel' && facilities.diesel !== false) return [];
    const known = facilities[facility];
    // Shown at once, like a new price is, and marked as the word of one driver.
    const has = known ?? facilitySuggestions.find((s) => s.facility === facility)?.has;
    return has === undefined ? [] : [{ facility, has, sure: known !== undefined }];
  });
  const open = hours && hours !== '24/7' ? readHours(hours) : null;
  const known = facts.length > 0 || clearanceIn !== undefined || open !== null || phone !== undefined;
  if (!known) return children ? <section className="facts" aria-label="At this station">{children}</section> : null;
  return (
    <section className="facts" aria-label="At this station">
      <h3>At this station</h3>
      <ul>
        {facts.map(({ facility, has, sure }) => (
          <li key={facility} className={has ? 'yes' : 'no'}>
            <FacilityIcon facility={facility} />
            <span>{has ? FACILITY_LOOKS[facility].yes : FACILITY_LOOKS[facility].no}{!sure && <small>One driver says</small>}</span>
          </li>
        ))}
      </ul>
      {clearanceIn !== undefined && <p>{truckPumps ? 'Truck pump' : 'Pump'} clearance {formatClearance(clearanceIn)}</p>}
      {truckPumps && (
        <p>
          The truck pumps are apart from the car pumps. <a href={directionsUrl(truckPumps.lat, truckPumps.lon, `${name} truck pumps`)}>Directions to the truck pumps</a>
        </p>
      )}
      {open && <p>{open.map((line) => <span className="line" key={line}>{line}</span>)}</p>}
      {phone && <p><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{formatPhone(phone)}</a></p>}
      {children}
      <p className="muted">
        From drivers and <a href={`https://www.openstreetmap.org/${id.slice('osm:'.length)}`} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>.
      </p>
    </section>
  );
}

/** The way Americans write a phone number, or as it was when it is not an American one. */
export function formatPhone(phone: string): string {
  const [, area, exchange, line] = /^1?(\d{3})(\d{3})(\d{4})$/.exec(phone.replace(/\D/g, '')) ?? [];
  return area ? `(${area}) ${exchange}-${line}` : phone;
}
