import { nameKey, UNNAMED } from '@openfumes/protocol';
import type { NearbyStation } from '../api/nearest.js';

/** A sign is read from no further than this from its station */
const REACH_M = 500;
/** How far to look when someone has to choose */
const CHOICE_M = 1600;
const MAX_CHOICES = 6;

/**
 * Which station a photo of a sign is from, given the stations nearest to where it was taken and the words on it. `sure`
 * is null when that is not clear, such as with two stations at one crossing and no name on the photo.
 */
export function findStation(near: readonly NearbyStation[], words: readonly string[]): { sure: NearbyStation | null; choices: NearbyStation[] } {
  const said = words.map(nameKey).filter((w) => w.length >= 2);
  const isNamed = ({ station }: NearbyStation) =>
    [station.name, station.brand].some((name) => {
      const key = name && name !== UNNAMED ? nameKey(name) : '';
      // "BP" is in many words, so a short name has to be all there is.
      return key !== '' && said.some((w) => w === key || (key.length >= 4 && w.includes(key)));
    });
  const within = near.filter((s) => s.awayM <= REACH_M);
  const named = within.filter(isNamed);
  const sure = named.length === 1 ? named[0]! : named.length === 0 && within.length === 1 ? within[0]! : null;
  const around = near.filter((s) => s.awayM <= CHOICE_M);
  return { sure, choices: [...around.filter(isNamed), ...around.filter((s) => !isNamed(s))].slice(0, MAX_CHOICES) };
}
