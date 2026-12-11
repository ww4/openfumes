import type { Event, EventTemplate } from 'nostr-tools/pure';
import { KIND_STATION_NAME } from './kinds.js';
import { stationGeohash } from './report.js';
import { agreesToOsm, fail, geohashTag, one, parseEvent, stationOf, stationTags, topicTag } from './tags.js';
import type { Result, StationId } from './types.js';

/** What a station with no name or brand in OpenStreetMap is called */
export const UNNAMED = 'Gas station';
export const MAX_NAME_LENGTH = 60;

/**
 * How someone knows a station's name: they saw the sign, it is printed on their receipt, or they found a page about the
 * station. Only names seen on the
 * sign may go to OpenStreetMap, which does not accept names taken from other maps.
 */
export type NameEvidence = { from: 'sign' } | { from: 'receipt' } | { from: 'link'; url: string };

/** A driver saying what a station is called. */
export interface NameReport {
  id: string;
  pubkey: string;
  createdAt: number;
  stationId: StationId;
  geohash: string;
  name: string;
  evidence: NameEvidence;
  /** Whether they agreed that OpenStreetMap gets it */
  forOsm: boolean;
}

/**
 * Tidy a typed name, or null if it is not one. Characters that hide or reorder text, and pictures, are taken out,
 * because the name is shown to everyone as if the app had written it.
 */
export function cleanStationName(text: string): string | null {
  const name = text
    .normalize('NFKC')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .replace(/[\p{C}\p{S}\p{Extended_Pictographic}\p{Variation_Selector}]/gu, (c) => (/[$+0-9]/.test(c) ? c : ''))
    .replace(/ +/g, ' ')
    .trim();
  if ([...name].length > MAX_NAME_LENGTH || /https?:|www\./i.test(name)) return null;
  return nameKey(name).length >= 2 ? name : null;
}

/**
 * Two names with the same key are the same name. Ignores capitals, accents, spaces, punctuation and a closing
 * "gas station", so "Casey's", "CASEYS" and "Caseys Gas Station" agree. Empty when nothing of the name is left.
 */
export function nameKey(name: string): string {
  const words = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}'’]/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/(^| )((gas|fuel|filling|service) )?station$/, '');
  return words === 'gas' || words === 'fuel' ? '' : words.replace(/ /g, '');
}

export function buildStationNameTemplate(input: { stationId: StationId; lat: number; lon: number; name: string; evidence: NameEvidence; forOsm?: boolean; createdAt: number }): EventTemplate {
  return {
    kind: KIND_STATION_NAME,
    created_at: input.createdAt,
    content: '',
    tags: [
      ...stationTags(input.stationId),
      ['g', stationGeohash(input.lat, input.lon)],
      ['name', input.name],
      input.evidence.from === 'link' ? ['evidence', 'link', input.evidence.url] : ['evidence', input.evidence.from],
      ...(input.forOsm ? [['contribute', 'osm']] : []),
      ['client', 'openfumes'],
      topicTag,
      ['alt', `The gas station here is called ${input.name}`],
    ],
  };
}

export function parseStationName(event: Event): Result<NameReport> {
  return parseEvent(event, KIND_STATION_NAME, () => {
    const stationId = stationOf(event);
    const name = one(event, 'name');
    if (cleanStationName(name) !== name) fail('bad name');
    return { id: event.id, pubkey: event.pubkey, createdAt: event.created_at, stationId, geohash: geohashTag(event), name, evidence: parseEvidence(event), forOsm: agreesToOsm(event) };
  });
}

function parseEvidence(event: Event): NameEvidence {
  const tags = event.tags.filter((t) => t[0] === 'evidence');
  const [, from, url] = tags[0] ?? [];
  if (tags.length !== 1) fail(`expected one evidence tag, found ${tags.length}`);
  if (from === 'sign' || from === 'receipt') return { from };
  if (from !== 'link' || url === undefined || cleanLink(url) !== url) return fail('bad evidence');
  return { from, url };
}

const MAX_LINK_LENGTH = 500;

/**
 * The first secure web address in a text, or null. Sharing a place from a maps app gives its name and address along with
 * the link. People tap these links, so an address that hides where it goes, such as one with a user name, is refused.
 */
export function cleanLink(text: string): string | null {
  const found = /https:\/\/\S+/i.exec(text)?.[0];
  if (!found) return null;
  try {
    const { href, username, password, hostname } = new URL(found);
    return username || password || !hostname.includes('.') || href.length > MAX_LINK_LENGTH ? null : href;
  } catch {
    return null;
  }
}
