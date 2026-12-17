// The reward coin, drawn the same in the page and on the map. Gold when a verified pledger stands behind it.

export const COIN_BOX = 24;
export const COIN_LOOKS = {
  gold: { rim: '#b86e00', face: '#ffc52e', shine: '#ffe9a3', bolt: '#8f4700' },
  grey: { rim: '#8b949e', face: '#d5dbe1', shine: '#eef2f6', bolt: '#6b7480' },
};
export type CoinLook = keyof typeof COIN_LOOKS | 'auto';

/**
 * A reward from someone's watch list, which rises a little each day until a driver reports a price. Only an outline, in
 * bronze, so that it never passes for a pledge.
 */
export const AUTO_COIN = { color: '#b06f3c', r: 10.2, width: 2.4 };

/** Circles from the back to the front, all centred on the coin. */
export const COIN_RINGS = [
  { r: 11.5, part: 'rim' },
  { r: 9.8, part: 'face' },
  { r: 8.2, part: 'shine' },
  { r: 7.2, part: 'face' },
] as const;
export const COIN_BOLT: [number, number][] = [[13.6, 5.4], [7.8, 13], [11.3, 13], [10.4, 18.6], [16.2, 11], [12.7, 11]];
