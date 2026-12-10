import type { StationView } from '@openfumes/scorer/views';
import { useEffect, useState } from 'react';
import { findAddress } from '../api/geocode.js';

/** The street and town of a station, shown once known. */
export function Address({ station }: { station: StationView }) {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setAddress(null);
    findAddress(station).then(
      (found) => { if (current) setAddress(found); },
      () => {}, // the page is complete without it
    );
    return () => { current = false; };
  }, [station.id]);
  return address && <p className="muted">{address}</p>;
}
