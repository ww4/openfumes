import { useEffect, useState } from 'react';
import { formatSats } from '../format.js';

/** Whether this device may show movement. Not where the browser cannot say. */
export const mayMove = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: no-preference)').matches;

/** An amount that counts up to what it is, in the same time whatever the amount. Screen readers get only the end. */
export function CountUp({ sats, delay, ms = 800 }: { sats: number; delay: number; ms?: number }) {
  const [shown, setShown] = useState(() => (mayMove() ? 0 : sats));
  useEffect(() => {
    if (!mayMove()) return setShown(sats);
    const begun = performance.now() + delay;
    let next = requestAnimationFrame(function step(now) {
      const done = Math.min(1, Math.max(0, (now - begun) / ms));
      setShown(Math.round(sats * (1 - (1 - done) ** 3)));
      if (done < 1) next = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(next);
  }, [sats, delay, ms]);
  return (
    <>
      <span aria-hidden="true">+{formatSats(shown)}</span>
      <span className="visually-hidden">{formatSats(sats)}</span>
    </>
  );
}
