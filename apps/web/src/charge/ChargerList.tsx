import type { ChargerView, LonLat } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import type { ChargerFilter } from '../api/client.js';
import { nearestChargers, type NearbyCharger } from '../api/nearest.js';
import { formatMiles } from '../format.js';
import { direction } from '../position.js';
import { reach } from '../where.js';
import { ChargerFilters } from './ChargerFilters.js';
import { ChargerRow } from './ChargerRow.js';

const MAX_ROWS = 50;

interface Props {
  here: LonLat;
  isDevice: boolean;
  filter: ChargerFilter;
  onFilter: (filter: ChargerFilter) => void;
  onSelect: (charger: ChargerView) => void;
}

/** Chargers around a point, nearest first. */
export function ChargerList({ here, isDevice, filter, onFilter, onSelect }: Props) {
  const [found, setFound] = useState<NearbyCharger[] | 'failed' | null>(null);
  const [lon, lat] = here;
  useEffect(() => {
    let current = true;
    nearestChargers([lon, lat], filter).then(
      ({ sites }) => { if (current) setFound(sites); },
      () => { if (current) setFound('failed'); },
    );
    return () => { current = false; };
  }, [lon, lat, filter]);

  return (
    <section className="stack" aria-label="Nearby chargers">
      <h2>Chargers {isDevice ? 'near you' : 'in this area'}</h2>
      <ChargerFilters filter={filter} onChange={onFilter} />
      {found === null && <p role="status">Finding chargers…</p>}
      {found === 'failed' && <p>The server did not answer, and no chargers here are saved on this device.</p>}
      {Array.isArray(found) && found.length === 0 && <p>No chargers like that within about {reach().around}.</p>}
      {Array.isArray(found) && (
        <ol className="rows">
          {found.slice(0, MAX_ROWS).map(({ site, awayM }) => (
            <ChargerRow key={site.id} charger={site} place={`${formatMiles(awayM)} ${direction(here, [site.lon, site.lat])}`} onSelect={onSelect} />
          ))}
        </ol>
      )}
    </section>
  );
}
