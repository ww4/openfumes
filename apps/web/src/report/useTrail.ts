import { useEffect, useRef, useState, type RefObject } from 'react';
import { isDriving, remember, type Fix } from '../position.js';

/**
 * Follow where the device is while something that takes photos is on the screen: to know where a photo was taken, and
 * not to offer the camera to someone who is driving. Kept in memory for a few minutes and never sent.
 */
export function useTrail(): { trail: RefObject<Fix[]>; driving: boolean } {
  const trail = useRef<Fix[]>([]);
  const [driving, setDriving] = useState(false);
  useEffect(() => {
    if (!navigator.geolocation?.watchPosition) return;
    const check = () => setDriving(isDriving(trail.current, Date.now()));
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        trail.current = remember(trail.current, { at: [coords.longitude, coords.latitude], time: timestamp, speed: coords.speed ?? null });
        check();
      },
      () => {}, // without a position, the person picks the station
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    const timer = setInterval(check, 5000);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearInterval(timer);
    };
  }, []);
  return { trail, driving };
}
