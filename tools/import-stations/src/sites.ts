import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { FACILITIES, UNNAMED, type Facilities, type StationId } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';
import type { MultiPolygon, Polygon } from 'geojson';

export type Tags = Record<string, string>;

/** A `highway=services` area: the grounds of a truck stop or a service plaza, with everything on them */
export interface Area {
  geometry: MultiPolygon | Polygon;
  box: [west: number, south: number, east: number, north: number];
  tags: Tags;
}

/**
 * How far truck pumps can be from the car pumps they belong to, where no area is drawn around both. Most pairs
 * are 45 to 110 m apart. Aerial photos showed that beyond 100 m it can be the place across the road.
 */
const PUMPS_APART_M = 100;
const M_PER_DEGREE = 111_195;

/** Opening hours that name a time. Others are `unknown`, or a note. */
const HOURS = /^24\/7$|\d{1,2}:\d\d/;
const ALWAYS = /^(24\/7|(Mo-Su )?00:00-24:00)$/;
const SHOPS = new Set(['convenience', 'kiosk', 'general', 'supermarket', 'deli', 'food']);
const YES = new Set(['yes', 'true', 'designated', 'only', 'customers', 'customer', 'permissive', 'separate']);

/** What the tags say a place has. https://wiki.openstreetmap.org/wiki/Tag:amenity%3Dfuel */
export function readFacilities(tags: Tags): Facilities {
  // Fuel keys are written with any capitals, such as fuel:Regular.
  const lower = new Map(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), v]));
  const says = (...keys: string[]): boolean | undefined => {
    const answers = keys.flatMap((key) => {
      const value = lower.get(key.toLowerCase())?.trim().toLowerCase();
      return value === 'no' ? [false] : value !== undefined && YES.has(value) ? [true] : [];
    });
    return answers.length === 0 ? undefined : answers.includes(true);
  };
  // Only a yes: a station without the fast pumps may still have room for trucks.
  const fastDiesel = says('fuel:HGV_diesel') === true;
  return known({
    trucks: fastDiesel || says('hgv'),
    diesel: fastDiesel || says('fuel:diesel'),
    def: says('fuel:adblue', 'fuel:DEF', 'fuel:def', 'fuel:adblue:canister'),
    // Only a yes for the grades of gasoline. Octanes differ by region: in the mountain states regular is 85 or 86, so
    // octane_87=no there does not mean that the station has no regular.
    regular: says('fuel:octane_85', 'fuel:octane_86', 'fuel:octane_87', 'fuel:regular', 'fuel:gasoline_87') || undefined,
    midgrade: says('fuel:octane_89', 'fuel:midgrade', 'fuel:plus', 'fuel:gasoline_89') || undefined,
    premium: says('fuel:octane_91', 'fuel:octane_92', 'fuel:octane_93', 'fuel:premium', 'fuel:gasoline_91', 'fuel:gasoline_93') || undefined,
    taxfree_diesel: says('fuel:taxfree_diesel', 'fuel:off-road_diesel', 'fuel:offroad_diesel', 'fuel:offroaddiesel', 'fuel:dyed_diesel', 'fuel:red_diesel'),
    ethanol_free: says('fuel:ethanol_free', 'fuel:ethanol-free', 'fuel:e0', 'fuel:no-ethanol'),
    e85: says('fuel:e85'),
    unl88: says('fuel:e15', 'fuel:octane_88', 'fuel:e15_octane_88'),
    kerosene: says('fuel:kerosene'),
    propane: says('fuel:propane'),
    open24: HOURS.test(tags.opening_hours ?? '') ? ALWAYS.test(tags.opening_hours!) : undefined,
    store: SHOPS.has(tags.shop ?? '') || says('shop'),
    toilets: says('toilets'),
    showers: says('shower'),
    air: says('compressed_air'),
    carWash: says('car_wash'),
    atm: says('atm'),
    cards: says('payment:cards', 'payment:credit_cards', 'payment:debit_cards', 'payment:visa', 'payment:mastercard'),
    cash: says('payment:cash'),
    selfService: says('self_service'),
  });
}

/** How to reach a place, and when it is open. */
export function readContact(tags: Tags): Pick<Station, 'phone' | 'hours' | 'address'> {
  const phone = (tags.phone ?? tags['contact:phone'])?.split(/[;,]/)[0]!.trim();
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  return {
    ...(phone && /^\+?[\d\s().-]{10,20}$/.test(phone) && { phone }),
    ...(HOURS.test(tags.opening_hours ?? '') && { hours: tags.opening_hours! }),
    ...(tags['addr:street'] && tags['addr:city'] && { address: `${street}, ${tags['addr:city']}` }),
  };
}

/** Read `maxheight` in inches, rounded down. A bare number is in metres. Null when it is missing or makes no sense. */
export function readClearance(text: string | undefined): number | null {
  const feet = /^(\d{1,2})\s*(?:'|ft)\s*(?:(\d{1,2})\s*(?:"|in)?)?$/.exec(text?.trim() ?? '');
  const metres = /^(\d(?:\.\d+)?)(?:\s*m)?$/.exec(text?.trim() ?? '');
  const inches = feet ? Number(feet[1]) * 12 + Number(feet[2] ?? 0) : metres ? Math.floor(Number(metres[1]) / 0.0254) : 0;
  return inches >= 6 * 12 && inches <= 25 * 12 ? inches : null;
}

/**
 * Put together what OpenStreetMap has in pieces. At most truck stops the pumps for cars and the pumps for trucks are drawn
 * as two stations, often with the name on only the first, and that one marked as not for trucks. An area may be drawn
 * around both. Every station stays in the list, because reports name it by its id. The lesser of a pair gets `partOf`.
 */
export function joinSites(stations: Station[], tagsOf: ReadonlyMap<StationId, Tags>, areas: Area[]): Station[] {
  const places = stations.map((station): Place => {
    const tags = tagsOf.get(station.id) ?? {};
    return { station, tags, own: readFacilities(tags), area: null, parts: [], partOf: null };
  });
  const near = grid(places);
  for (const area of areas) {
    const [west, south, east, north] = area.box;
    for (const place of near(west, south, east, north)) {
      const { lat, lon } = place.station;
      // The smallest one, where one area is inside another.
      if ((!place.area || size(area) < size(place.area)) && booleanPointInPolygon([lon, lat], area.geometry)) place.area = area;
    }
  }

  // The best known first, so that a station is never made part of one that is itself part of another.
  for (const place of [...places].sort(byRank)) {
    const { lat, lon } = place.station;
    const [y, x] = [0.01, 0.01 / Math.cos((lat * Math.PI) / 180)];
    const main = near(lon - x, lat - y, lon + x, lat + y)
      .filter((other) => other.partOf === null && byRank(other, place) < 0 && isSameSite(other, place))
      .sort((a, b) => apart(a, place) - apart(b, place))[0];
    if (!main) continue;
    place.partOf = main;
    main.parts.push(place);
  }

  const inArea = new Map<Area, Place[]>();
  for (const place of places) if (place.area && !place.partOf) inArea.set(place.area, [...(inArea.get(place.area) ?? []), place]);
  const details = new Map(places.filter((p) => !p.partOf).map((p) => [p, describe(p, (p.area && inArea.get(p.area)) ?? [])]));
  return places.map((place): Station => {
    const main = place.partOf;
    if (!main) return { ...place.station, ...details.get(place) };
    const { name, brand } = { ...main.station, ...details.get(main) };
    const facilities = { ...place.own, ...(main.area && place.own.trucks === undefined && { trucks: readFacilities(main.area.tags).trucks }) };
    return { ...place.station, name, brand, ...(Object.keys(facilities).length > 0 && { facilities }), partOf: main.station.id };
  });
}

interface Place {
  station: Station;
  tags: Tags;
  own: Facilities;
  area: Area | null;
  parts: Place[];
  partOf: Place | null;
}

/** What to add to a station that stands for its whole site. `neighbours` are the stations in the same area, itself included. */
function describe(place: Place, neighbours: Place[]): Partial<Station> {
  const { station, area, parts, own } = place;
  const pumps = [own, ...parts.map((p) => p.own)];
  const around = area ? readFacilities(area.tags) : {};
  const facilities: Facilities = {};
  for (const facility of FACILITIES) {
    const answers = pumps.flatMap((p) => p[facility] ?? []);
    const here = answers.length === 0 ? undefined : answers.includes(true);
    // Car pumps marked "no trucks" inside a truck stop: trucks have their own, unless another station there has them.
    const elsewhere = facility === 'trucks' && here === false && neighbours.some((n) => n !== place && [n, ...n.parts].some((p) => p.own.trucks));
    const answer = here === undefined || (facility === 'trucks' && around.trucks && !elsewhere) ? (around[facility] ?? here) : here;
    if (answer !== undefined) facilities[facility] = answer;
  }

  const truckPart = own.trucks ? undefined : parts.filter((p) => p.own.trucks).sort((a, b) => apart(a, place) - apart(b, place))[0];
  const clearance = readClearance((truckPart ?? place).tags.maxheight);
  const brand = area?.tags.brand;
  const nameless = isNameless(station) && brand !== undefined && neighbours.every((n) => isNameless(n.station));
  return {
    ...readContact({ ...area?.tags, ...place.tags }),
    ...(nameless && { name: area?.tags.name || brand, brand }),
    ...(Object.keys(facilities).length > 0 && { facilities }),
    ...(truckPart && { truckPumps: { lat: truckPart.station.lat, lon: truckPart.station.lon } }),
    ...(clearance !== null && { clearanceIn: clearance }),
  };
}

function isSameSite(main: Place, part: Place): boolean {
  const sameArea = main.area !== null && main.area === part.area;
  if (!sameArea && ((main.area && part.area) || apart(main, part) > PUMPS_APART_M)) return false;
  if (isNameless(part.station)) return sameArea || main.own.trucks === true || part.own.trucks === true;
  // Two with the same name are joined only at truck stops. Elsewhere nothing here says that they are one place.
  return label(main.station) === label(part.station) && (sameArea || main.own.trucks === true || part.own.trucks === true);
}

/** Named stations first, then the pumps that cars use, then by id. */
function byRank(a: Place, b: Place): number {
  return (
    Number(isNameless(a.station)) - Number(isNameless(b.station)) ||
    Number(a.own.trucks === true) - Number(b.own.trucks === true) ||
    (a.station.id < b.station.id ? -1 : a.station.id > b.station.id ? 1 : 0)
  );
}

const isNameless = ({ name, brand }: Station) => name === UNNAMED && brand === null;
const label = ({ name, brand }: Station) => (brand ?? name).toLowerCase();
const size = ({ box: [west, south, east, north] }: Area) => (east - west) * (north - south);

function apart({ station: a }: Place, { station: b }: Place): number {
  return Math.hypot((a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180), a.lat - b.lat) * M_PER_DEGREE;
}

function known(answers: { [F in keyof Facilities]: boolean | undefined }): Facilities {
  return Object.fromEntries(Object.entries(answers).filter(([, value]) => value !== undefined));
}

/** Finds places in a box without looking at all of them. */
function grid(places: Place[]) {
  const CELL = 0.02;
  const cells = new Map<string, Place[]>();
  const cell = (n: number) => Math.floor(n / CELL);
  for (const place of places) {
    const key = `${cell(place.station.lon)} ${cell(place.station.lat)}`;
    cells.set(key, [...(cells.get(key) ?? []), place]);
  }
  return (west: number, south: number, east: number, north: number): Place[] => {
    const found: Place[] = [];
    for (let x = cell(west); x <= cell(east); x++) for (let y = cell(south); y <= cell(north); y++) found.push(...(cells.get(`${x} ${y}`) ?? []));
    return found.filter(({ station: { lat, lon } }) => lon >= west && lon <= east && lat >= south && lat <= north);
  };
}
