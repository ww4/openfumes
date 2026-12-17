/** Numbers that nothing else on Nostr used when they were picked. docs/kinds.md says how that was checked. */
export const KIND_REPORT = 3660;
export const KIND_POINTS = 3661;
export const KIND_STATION_PRICE = 33660;
export const KIND_PLEDGE = 3662;
export const KIND_CLAIM = 3663;
/** What the sign at a station says */
export const KIND_STATION_NAME = 3664;
/** One half of moving an account from one key to another */
export const KIND_MOVE = 3665;
/** What charging costs at a public charger */
export const KIND_CHARGE_REPORT = 3666;
/** What a station has, such as showers or room for trucks */
export const KIND_FACILITIES = 3667;
/** The scorer's word that it accepted these events. Addressable, so that a newer list replaces one with the same d tag. */
export const KIND_COPIED = 33668;
/** Stations whose owner pays a small reward, rising each day, for a price after some days without one. Addressable by the d tag. */
export const KIND_BOUNTY_LIST = 33669;
/** Defined by NIP-09 and NIP-57 */
export const KIND_DELETION = 5;
export const KIND_ZAP_REQUEST = 9734;
export const KIND_ZAP_RECEIPT = 9735;

/**
 * Until December 2026 these events had other numbers, which another app turned out to use as well. Servers still hold
 * some, signed, so they cannot be renumbered. They are still read, but relays take no new ones.
 */
export const OLD_KINDS: Readonly<Record<number, number>> = {
  1573: KIND_REPORT,
  1574: KIND_POINTS,
  1575: KIND_PLEDGE,
  1576: KIND_CLAIM,
  1577: KIND_STATION_NAME,
  1578: KIND_MOVE,
  1579: KIND_CHARGE_REPORT,
  31573: KIND_STATION_PRICE,
};
