import { centsWithTenth, COUNTRIES, formatMills, FUELS, type Country, type Fuel } from '@openfumes/protocol';
import { npubEncode } from 'nostr-tools/nip19';

export { FUEL_NAMES, fuelWord } from '@openfumes/protocol';

/** Fuels that only some stations sell, asked about only where the station is known to sell them */
export const EXTRA_FUELS: readonly Fuel[] = FUELS.filter((f) => !['regular', 'midgrade', 'premium', 'diesel'].includes(f));

const METRES_PER_MILE = 1609.344;

/**
 * A price as the signs show it, without its unit. US pump prices end in nine tenths of a cent, so that is shown even when
 * a report left it out. In Canada it is cents, such as `159.9`.
 */
export function formatPrice(mills: number, country: Country): string {
  if (!COUNTRIES[country].finalNine) return centsWithTenth(mills);
  return `$${formatMills(Math.floor(mills / 10) * 10 + 9)}`;
}

/** A public key, shortened for showing. */
export function shortKey(pubkey: string): string {
  const npub = npubEncode(pubkey);
  return `${npub.slice(0, 12)}…${npub.slice(-6)}`;
}

export function formatSats(sats: number): string {
  return `${sats.toLocaleString('en-US')} ${sats === 1 ? 'sat' : 'sats'}`;
}

export function formatAge(observedAt: number, now: number): string {
  const minutes = Math.floor((now - observedAt) / 60);
  if (minutes < 5) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export function formatMiles(metres: number): string {
  const miles = metres / METRES_PER_MILE;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

/** A distance the way the road signs at a station give it */
export function formatDistance(metres: number, country: Country): string {
  if (COUNTRIES[country].distance === 'mi') return formatMiles(metres);
  const km = metres / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

export const unixNow = () => Math.floor(Date.now() / 1000);

/** A height in inches, the way signs on bridges and canopies show it. */
export function formatClearance(inches: number, country: Country): string {
  if (COUNTRIES[country].distance === 'km') return `${(Math.floor(inches * 0.254) / 10).toFixed(1)} m`; // never more than it is
  return `${Math.floor(inches / 12)}′ ${inches % 12}″`;
}
