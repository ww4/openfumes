import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import type { MultiPolygon, Polygon } from 'geojson';
import { UNNAMED, type StationId } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';
import { STATE_REGION } from './regions.js';
import { joinSites, type Area, type Tags } from './sites.js';

export interface Element {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** Turn an Overpass `out center tags` response into stations. Elements without coordinates are skipped. */
export function toStations(overpass: unknown, region: string): Station[] {
  const { elements, remark } = overpass as { elements?: Element[]; remark?: string };
  if (remark) throw new Error(`Overpass result is incomplete: ${remark}`);
  if (!Array.isArray(elements)) throw new Error('Overpass result has no elements');

  return elements.flatMap(({ type, id, lat, lon, center, tags = {} }) => {
    const at = center ?? { lat, lon };
    if (tags.amenity !== 'fuel' || at.lat === undefined || at.lon === undefined) return [];
    const brand = tags.brand || null;
    return [{ id: `osm:${type}/${id}`, name: tags.name || brand || UNNAMED, brand, lat: at.lat, lon: at.lon, region }];
  });
}

/** One list without repeated ids, sorted by id. The first copy of a repeated station wins. */
export function mergeStations(lists: Station[][]): Station[] {
  const byId = new Map<string, Station>();
  for (const station of lists.flat()) {
    if (!byId.has(station.id)) byId.set(station.id, station);
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

interface Osm {
  elements: Element[];
  /** Border of each state, by state code */
  borders: Map<string, MultiPolygon | Polygon>;
  /** The grounds of truck stops and service plazas */
  areas: Area[];
}

/** Every station in the US, sorted by id, from the lines that osmium exported. */
export function buildStations(lines: string[], log: (line: string) => void = () => {}): Station[] {
  const osm = readGeojson(lines);
  const byState = groupByState(osm);
  const lists = Object.entries(STATE_REGION).sort().map(([state, region]) => {
    const stations = toStations({ elements: byState.get(state) }, region);
    log(`${state} ${region} ${stations.length}`);
    if (stations.length === 0) throw new Error(`No stations found for ${state}`);
    return stations;
  });
  const tagsOf = new Map(osm.elements.map(({ type, id, tags = {} }): [StationId, Tags] => [`osm:${type}/${id}`, tags]));
  return joinSites(mergeStations(lists), tagsOf, osm.areas);
}

/** Read the lines of `osmium export -f geojsonseq -a type,id`: stations in the shape Overpass returns, state borders, and service areas. */
export function readGeojson(lines: string[]): Osm {
  const elements = new Map<string, Element>();
  const borders: Osm['borders'] = new Map();
  const areas: Area[] = [];
  for (const line of lines) {
    if (!line) continue;
    const { geometry, properties } = JSON.parse(line) as {
      geometry: { type: 'Point' | 'LineString'; coordinates: unknown[] } | MultiPolygon | Polygon;
      properties: Record<string, string> & { '@type': Element['type']; '@id': number };
    };
    const { '@type': type, '@id': id, ...tags } = properties;
    if (tags.amenity === 'fuel') {
      const at = bboxCentre(geometry.coordinates);
      elements.set(`${type}/${id}`, type === 'node' ? { type, id, ...at, tags } : { type, id, center: at, tags });
    }
    const isArea = geometry.type === 'Polygon' || geometry.type === 'MultiPolygon';
    if (tags.highway === 'services' && isArea) areas.push({ geometry, box: bbox(geometry.coordinates), tags });
    const state = tags.admin_level === '4' ? /^US-([A-Z]{2})$/.exec(tags['ISO3166-2'] ?? '')?.[1] : undefined;
    if (state && isArea) borders.set(state, geometry);
  }
  return { elements: [...elements.values()], borders, areas };
}

/** Split the stations by the state they are in. Stations outside every border are dropped. */
export function groupByState({ elements, borders }: Pick<Osm, 'elements' | 'borders'>): Map<string, Element[]> {
  const states = [...borders].map(([state, geometry]) => ({ state, geometry, box: bbox(geometry.coordinates) }));
  const groups = new Map<string, Element[]>(states.map(({ state }) => [state, []]));
  for (const element of elements) {
    const { lat = NaN, lon = NaN } = element.center ?? element;
    const home = states.find(
      ({ geometry, box: [west, south, east, north] }) =>
        lon >= west && lon <= east && lat >= south && lat <= north && booleanPointInPolygon([lon, lat], geometry),
    );
    if (home) groups.get(home.state)?.push(element);
  }
  return groups;
}

function bbox(coordinates: unknown[]): [west: number, south: number, east: number, north: number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: unknown[]): void => {
    if (typeof c[0] !== 'number') return c.forEach((inner) => visit(inner as unknown[]));
    const [lon, lat] = c as [number, number];
    box[0] = Math.min(box[0], lon);
    box[1] = Math.min(box[1], lat);
    box[2] = Math.max(box[2], lon);
    box[3] = Math.max(box[3], lat);
  };
  visit(coordinates);
  return box;
}

function bboxCentre(coordinates: unknown[]): { lat: number; lon: number } {
  const [west, south, east, north] = bbox(coordinates);
  const middle = (a: number, b: number) => Math.round(((a + b) / 2) * 1e7) / 1e7; // OpenStreetMap stores seven decimals
  return { lat: middle(south, north), lon: middle(west, east) };
}
