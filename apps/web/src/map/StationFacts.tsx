import type { Facility } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { formatClearance } from '../format.js';
import { directionsUrl } from '../position.js';

const FACTS: [Facility, yes: string, no: string][] = [
  ['trucks', 'Semi trucks', 'No semi trucks'],
  ['def', 'DEF', 'No DEF'],
  ['showers', 'Showers', 'No showers'],
  ['toilets', 'Restrooms', 'No restrooms'],
];

/** What a station has besides gas. Says nothing when nothing is known. */
export function StationFacts({ station }: { station: StationView }) {
  const { id, name, facilities = {}, truckPumps, clearanceIn } = station;
  const facts = FACTS.flatMap(([facility, yes, no]) => {
    const has = facilities[facility];
    return has === undefined ? [] : [{ facility, has, text: has ? yes : no }];
  });
  if (facts.length === 0 && clearanceIn === undefined) return null;
  return (
    <section className="facts" aria-label="What is here">
      <ul>
        {facts.map(({ facility, has, text }) => <li key={facility} className={has ? 'yes' : 'no'}>{text}</li>)}
        {clearanceIn !== undefined && <li>{truckPumps ? 'Truck pump' : 'Pump'} clearance {formatClearance(clearanceIn)}</li>}
      </ul>
      {truckPumps && (
        <p>
          The truck pumps are apart from the car pumps. <a href={directionsUrl(truckPumps.lat, truckPumps.lon, `${name} truck pumps`)}>Directions to the truck pumps</a>
        </p>
      )}
      <p className="muted">
        From <a href={`https://www.openstreetmap.org/${id.slice('osm:'.length)}`} target="_blank" rel="noreferrer">OpenStreetMap</a>, which anyone can correct.
      </p>
    </section>
  );
}
