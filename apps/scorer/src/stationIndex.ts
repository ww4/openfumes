import RBush from 'rbush';

export type Bbox = [west: number, south: number, east: number, north: number];

/** Anything with a place on the map: a gas station or a charger */
export interface Site { id: string; lat: number; lon: number }

interface Item<T> { minX: number; minY: number; maxX: number; maxY: number; site: T }

/** Finds sites by area without looking at all of them. */
export class StationIndex<T extends Site> {
  readonly #tree = new RBush<Item<T>>();

  constructor(sites: Iterable<T>) {
    this.#tree.load(
      Array.from(sites, (site) => ({ minX: site.lon, maxX: site.lon, minY: site.lat, maxY: site.lat, site })),
    );
  }

  within([minX, minY, maxX, maxY]: Bbox): T[] {
    return this.#tree.search({ minX, minY, maxX, maxY }).map((item) => item.site);
  }
}
