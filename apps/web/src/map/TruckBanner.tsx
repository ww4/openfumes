import { useState } from 'react';

/** Says that truck mode is on, and what it shows when asked. */
export function TruckBanner({ onOff }: { onOff: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="truck-banner" aria-label="Truck Mode">
      <div className="truck-banner-head">
        <h2>Truck Mode</h2>
        <button type="button" className="truck-banner-more" aria-label="About truck mode" aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
          </svg>
        </button>
      </div>
      {open && (
        <div className="truck-banner-body">
          <p>
            Only stations known to have room for semi trucks, from <a href="https://wiki.openstreetmap.org/wiki/Key:hgv" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, drivers, and the store lists of truck stop chains. A hollow orange dot is a truck stop that only a chain's list has so far. If one is missing, turn off truck mode, open the station and use the pencil beside "At this station".
          </p>
          <button type="button" className="link" onClick={onOff}>Turn off truck mode</button>
        </div>
      )}
    </section>
  );
}
