import { EARNING_STATIONS } from '@openfumes/scoring';
import { useState } from 'react';

/** Told once a report was sent: points and rewards pause for more places today */
export function AtLimit() {
  return (
    <p role="status" className="notice">
      You've reported prices at {EARNING_STATIONS} different places in the last 24 hours. Thank you! Prices from more places still show on the
      map, but points and rewards for them pause until the first of those {EARNING_STATIONS} is a day old.
    </p>
  );
}

/** Whether to show `AtLimit`, and how to find out after a report was sent. The report counts whether or not that is known. */
export function useAtLimit(ask: () => Promise<boolean>): { atLimit: boolean; check: () => void } {
  const [atLimit, setAtLimit] = useState(false);
  return { atLimit, check: () => void ask().then(setAtLimit, () => {}) };
}
