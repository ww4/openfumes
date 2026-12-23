import type { ActivityCell, ActivityView, LonLat } from '@openfumes/scorer/views';
import type { FeatureCollection } from 'geojson';
import { AttributionControl, Map as MapLibre, Marker, NavigationControl, type IControl, type ExpressionSpecification, type GeoJSONSource, type LngLat, type SymbolLayerSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { config } from '../config.js';
import { openingBox } from '../where.js';
import type { Mark } from './marks.js';
import { Follower, locationPermission } from './follow.js';
import type { Look } from './comeBack.js';
import { useDark } from '../theme.js';
import { AUTO_COIN, COIN_BOLT, COIN_BOX, COIN_LOOKS, COIN_RINGS, type CoinLook } from '../ui/coin.js';

export type Bbox = [west: number, south: number, east: number, north: number];

interface Props {
  marks: Mark[];
  line: LonLat[] | null;
  selectedId: string | null;
  /** Where to look first, or null for the whole country */
  start: LonLat | null;
  /** Exactly where the map was before the app had to start again. Read once. */
  resume?: Look | null;
  onSelect: (id: string) => void;
  onMove: (bbox: Bbox, look: Look) => void;
  /** Truck mode: on, off, or null where it does not apply, as with chargers */
  trucks?: boolean | null;
  onTrucks?: (on: boolean) => void;
  /** Rewards mode: on, off, or null where it does not apply */
  bounties?: boolean | null;
  onBounties?: (on: boolean) => void;
  /** Places to bring into view: one is shown up close, more are fitted in. A new array moves the map again. */
  focus?: LonLat[] | null;
  /** False while the person looks at something the map should not be pulled away from: a station, a search result, a route */
  mayFollow?: boolean;
  /** Changes each time the person asks to go to where they are, as by tapping the Map tab again */
  locate?: number;
  /** The location button was tapped */
  onLocate?: () => void;
  /** The person moved the map by hand */
  onUserMove?: () => void;
  /** Each fresh position of the device. It stays on the device. */
  onPosition?: (at: LonLat) => void;
  /** A place someone searched for, marked with a pin until another is picked, or null for none */
  pin?: { at: LonLat; label: string } | null;
  /** Areas where stations have recent prices, shaded while the map is too wide for stations, or null to show none */
  activity?: ActivityView | null;
  /** Inside a page that scrolls, so one finger scrolls the page and it takes two to move the map */
  cooperative?: boolean;
}

/** How strongly each shade of `ActivityCell` fills its area. Matches the key in ActivityNote. */
const ACTIVITY_OPACITY: ExpressionSpecification = ['match', ['get', 'shade'], 3, 0.85, 2, 0.55, 0.3];
/** From this zoom an area is about a dozen pixels across, wide enough to draw as its own shape */
const ACTIVITY_SHAPE_ZOOM = 5;

/** Truck stops from the chains' own store lists. https://www.alltheplaces.xyz is CC0, so this is thanks, not a duty. */
const TRUCK_STOP_CREDIT = 'Truck stops from <a href="https://www.alltheplaces.xyz" target="_blank" rel="noopener noreferrer">All The Places</a>';

/** The layers that can be tapped to choose a station */
const LAYERS = ['stations', 'blanks', 'names', 'prices'];
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Price tags are small highway signs. Their colour says how old the price is, and yellow is the cheapest on a route. */
const TAGS = {
  cheapest: { fill: '#ffd21f', edge: '#17212b' },
  fresh: { fill: '#0a4a94', edge: '#ffffff' },
  aging: { fill: '#8f4700', edge: '#ffffff' },
  stale: { fill: '#55606c', edge: '#ffffff' },
  none: { fill: '#ffffff', edge: '#8b949e' },
};
const LIGHT = { quiet: '#55606c', pot: '#8f4700', name: '#17212b', halo: '#ffffff', route: '#0a4a94', unconfirmed: '#8f4700' };
const DARK = { quiet: '#a3adb8', pot: '#ffb454', name: '#eef2f6', halo: '#10151b', route: '#5aa5ff', unconfirmed: '#ffb454' };
/** The ring around a truck stop that only a chain's list has. Reads on light and dark maps alike. */
const UNCONFIRMED = '#d97a00';

/** A rounded tag with a pointer under its middle, which MapLibre stretches to fit the price. */
function drawTag({ fill, edge }: { fill: string; edge: string }) {
  const [width, height, pointer, ratio] = [44, 26, 6, 2];
  const canvas = document.createElement('canvas');
  canvas.width = width * ratio;
  canvas.height = (height + pointer) * ratio;
  const c = canvas.getContext('2d')!;
  c.scale(ratio, ratio);
  const middle = width / 2;
  c.beginPath();
  c.roundRect(1, 1, width - 2, height - 2, 5);
  c.moveTo(middle - pointer, height - 1.5);
  c.lineTo(middle, height + pointer - 1);
  c.lineTo(middle + pointer, height - 1.5);
  c.lineWidth = 2;
  c.strokeStyle = edge;
  c.stroke();
  c.fillStyle = fill;
  c.fill();
  return {
    image: c.getImageData(0, 0, canvas.width, canvas.height),
    options: {
      pixelRatio: ratio,
      // Both sides of the pointer stretch equally, which keeps it in the middle.
      stretchX: [[8 * ratio, 14 * ratio], [(width - 14) * ratio, (width - 8) * ratio]] as [number, number][],
      stretchY: [[8 * ratio, 18 * ratio]] as [number, number][],
      content: [6 * ratio, 4 * ratio, (width - 6) * ratio, (height - 4) * ratio] as [number, number, number, number],
    },
  };
}

const COIN_RATIO = 3;

/** The reward coin as a picture, `size` pixels wide. */
function drawCoin(name: CoinLook, size: number): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * COIN_RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(canvas.width / COIN_BOX, canvas.width / COIN_BOX);
  if (name === 'auto') {
    c.beginPath();
    c.arc(COIN_BOX / 2, COIN_BOX / 2, AUTO_COIN.r, 0, 2 * Math.PI);
    c.lineWidth = AUTO_COIN.width;
    c.strokeStyle = AUTO_COIN.color;
    c.stroke();
    c.beginPath();
    COIN_BOLT.forEach(([x, y]) => c.lineTo(x, y));
    c.closePath();
    c.fillStyle = AUTO_COIN.color;
    c.fill();
    return c.getImageData(0, 0, canvas.width, canvas.height);
  }
  const look = COIN_LOOKS[name];
  for (const { r, part } of COIN_RINGS) {
    c.beginPath();
    c.arc(COIN_BOX / 2, COIN_BOX / 2, r, 0, 2 * Math.PI);
    c.fillStyle = look[part];
    c.fill();
  }
  c.beginPath();
  COIN_BOLT.forEach(([x, y]) => c.lineTo(x, y));
  c.closePath();
  c.fillStyle = look.bolt;
  c.fill();
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export default function MapView({ marks, line, selectedId, start, resume = null, onSelect, onMove, trucks = null, onTrucks, bounties = null, onBounties, focus = null, pin = null, activity = null, cooperative = false, mayFollow = true, locate = 0, onLocate, onUserMove, onPosition }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre>(null);
  const ready = useRef(false);
  const dark = useDark();
  /** Where the last map was looking, for the one that replaces it when the theme changes */
  const view = useRef<{ center: LngLat | LonLat; zoom: number } | null>(resume);
  // What the map shows and calls, readable from event handlers set up once.
  const latest = useRef({ marks, line, selectedId, onSelect, onMove, trucks, onTrucks, bounties, onBounties, activity });
  latest.current = { marks, line, selectedId, onSelect, onMove, trucks, onTrucks, bounties, onBounties, activity };
  const following = useRef({ mayFollow, onPosition, onLocate, onUserMove });
  following.current = { mayFollow, onPosition, onLocate, onUserMove };
  const locateButton = useRef<HTMLButtonElement | null>(null);
  const dot = useRef<{ at: LonLat; marker: Marker | null }>({ at: [0, 0], marker: null });
  const follower = useRef<Follower | null>(null);

  /** The blue dot where the device is, on whichever map is showing */
  function drawDot(at: LonLat) {
    dot.current.at = at;
    const m = map.current;
    if (!m) return;
    if (!dot.current.marker) {
      const element = document.createElement('div');
      element.className = 'maplibregl-user-location-dot';
      element.setAttribute('aria-label', 'You are here');
      element.setAttribute('role', 'img');
      dot.current.marker = new Marker({ element }).setLngLat(at).addTo(m);
    } else dot.current.marker.setLngLat(at);
  }

  /** The location button shows whether the map is following */
  function showLocate(state: { following: boolean; watching: boolean }) {
    const button = locateButton.current;
    if (!button) return;
    button.classList.toggle('maplibregl-ctrl-geolocate-active', state.watching && state.following);
    button.classList.toggle('maplibregl-ctrl-geolocate-background', state.watching && !state.following);
    button.setAttribute('aria-pressed', String(state.watching && state.following));
  }

  useEffect(() => {
    const f = new Follower({
      geolocation: navigator.geolocation,
      permission: locationPermission,
      page: document,
      now: () => Date.now(),
      onFix: (at) => { drawDot(at); following.current.onPosition?.(at); },
      moveTo: (at, closer) => {
        const m = map.current;
        if (!m) return;
        if (closer) m.flyTo({ center: at, zoom: Math.max(m.getZoom(), 13), duration: 600 });
        else m.easeTo({ center: at, duration: 400 });
      },
      mayMove: () => following.current.mayFollow,
      onState: showLocate,
    });
    follower.current = f;
    void f.start();
    return () => { f.dispose(); follower.current = null; };
  }, []);

  // The Map tab tapped again
  useEffect(() => { if (locate > 0) follower.current?.locate(); }, [locate]);
  const truckButton = useRef<HTMLButtonElement | null>(null);
  const bountyButton = useRef<HTMLButtonElement | null>(null);

  /** The rewards button shows the mode it is in. */
  function showBounties() {
    const button = bountyButton.current;
    if (!button) return;
    const { bounties } = latest.current;
    button.parentElement!.hidden = bounties === null;
    button.setAttribute('aria-pressed', String(bounties === true));
  }

  /** The truck button shows the mode it is in. */
  function showTrucks() {
    const button = truckButton.current;
    if (!button) return;
    const { trucks } = latest.current;
    button.parentElement!.hidden = trucks === null;
    button.setAttribute('aria-pressed', String(trucks === true));
  }

  function draw() {
    const m = map.current;
    if (!m || !ready.current) return;
    const { marks, line, selectedId, activity } = latest.current;
    (m.getSource('activity') as GeoJSONSource).setData(toCells(activity));
    (m.getSource('activity-dots') as GeoJSONSource).setData(toCellDots(activity));
    (m.getSource('stations') as GeoJSONSource).setData(toFeatures(marks, selectedId));
    (m.getSource('route') as GeoJSONSource).setData(
      line ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } } : EMPTY,
    );
  }

  useEffect(() => {
    const m = new MapLibre({
      container: container.current!,
      style: dark ? config.mapStyleDarkUrl : config.mapStyleUrl,
      ...(view.current ?? { bounds: openingBox() }),
      // The credits go bottom left, away from the column of buttons on the right.
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      cooperativeGestures: cooperative,
    });
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(toggleControl(TRUCK, 'Truck mode', (button) => {
      truckButton.current = button;
      button.addEventListener('click', () => latest.current.onTrucks?.(latest.current.trucks !== true));
      showTrucks();
    }), 'top-right');
    m.addControl(toggleControl(coinIcon(), 'Rewards only', (button) => {
      bountyButton.current = button;
      button.addEventListener('click', () => latest.current.onBounties?.(latest.current.bounties !== true));
      showBounties();
    }), 'top-right');
    // Last, nearest the thumb. Added in the order they stand, so a keyboard or screen reader meets them that way too.
    m.addControl(locateControl((button) => {
      locateButton.current = button;
      button.addEventListener('click', () => { following.current.onLocate?.(); follower.current?.locate(); });
    }), 'top-right');
    // The dot is kept when the map is made again for the other theme.
    dot.current.marker = null;
    if (follower.current && dot.current.at[0] !== 0) drawDot(dot.current.at);
    // Moving the map by hand stops following. Moves the app makes have no event from a finger or mouse.
    m.on('movestart', (e) => {
      if (!(e as { originalEvent?: Event }).originalEvent) return;
      follower.current?.stopFollowing();
      following.current.onUserMove?.();
    });

    // MapLibre opens the map credits at first and folds them only after the first drag. Start them folded: the i
    // button still opens them.
    m.addControl(new AttributionControl({ compact: true, customAttribution: TRUCK_STOP_CREDIT }), 'bottom-left');
    const foldCredits = () => container.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
    m.once('idle', foldCredits);

    m.on('load', () => {
      const colors = dark ? DARK : LIGHT;
      for (const [state, look] of Object.entries(TAGS)) {
        const { image, options } = drawTag(look);
        m.addImage(`tag-${state}`, image, options);
      }
      m.addImage('coin-gold', drawCoin('gold', 20), { pixelRatio: COIN_RATIO });
      m.addImage('coin-grey', drawCoin('grey', 14), { pixelRatio: COIN_RATIO });
      m.addImage('coin-auto', drawCoin('auto', 12), { pixelRatio: COIN_RATIO });
      m.addImage('no-coin', new ImageData(1, 1));
      m.addSource('activity', { type: 'geojson', data: EMPTY });
      m.addSource('activity-dots', { type: 'geojson', data: EMPTY });
      m.addSource('route', { type: 'geojson', data: EMPTY });
      m.addSource('stations', { type: 'geojson', data: EMPTY });
      // Seen from far out, an area is only a few pixels wide, so it is drawn as a dot until it is big enough to show its shape.
      m.addLayer({
        id: 'activity', type: 'fill', source: 'activity', minzoom: ACTIVITY_SHAPE_ZOOM,
        paint: { 'fill-color': colors.route, 'fill-opacity': ACTIVITY_OPACITY, 'fill-outline-color': colors.halo },
      });
      m.addLayer({
        id: 'activity-dots', type: 'circle', source: 'activity-dots', maxzoom: ACTIVITY_SHAPE_ZOOM,
        paint: {
          'circle-color': colors.route,
          'circle-opacity': ACTIVITY_OPACITY,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 4, ACTIVITY_SHAPE_ZOOM, 6],
        },
      });
      m.addLayer({
        id: 'route', type: 'line', source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': colors.route, 'line-width': 5, 'line-opacity': 0.55 },
      });
      const dot = ['match', ['get', 'state'], ...Object.entries(TAGS).flatMap(([k, t]) => [k, k === 'none' ? t.edge : t.fill]), TAGS.none.edge] as unknown as string;
      m.addLayer({
        id: 'stations', type: 'circle', source: 'stations',
        layout: { 'circle-sort-key': ['-', 0, ['get', 'order']] }, // reported prices on top
        paint: {
          // A truck stop that only a chain's list has is a hollow amber ring, so it does not pass for one on the map.
          'circle-color': ['case', ['get', 'unconfirmed'], colors.halo, dot] as unknown as string,
          'circle-radius': ['case', ['get', 'selected'], 9, 5],
          'circle-stroke-color': ['case', ['get', 'unconfirmed'], UNCONFIRMED, colors.halo] as unknown as string,
          'circle-stroke-width': ['case', ['get', 'unconfirmed'], 2.5, 2] as unknown as number,
        },
      });
      // Where labels collide, the layer added last wins: prices, then names, then the tags with only dashes.
      const tag = (id: string, textSize: number, textColor: string | ExpressionSpecification, offset: number, hasPrice: boolean): SymbolLayerSpecification => ({
        id, type: 'symbol', source: 'stations',
        filter: [hasPrice ? '!=' : '==', ['get', 'state'], 'none'],
        layout: {
          'icon-image': ['concat', 'tag-', ['get', 'state']],
          'icon-text-fit': 'both',
          'text-field': ['format', ['get', 'price'], {}, ['get', 'tenths'], { 'font-scale': 0.6, 'vertical-align': 'top' }],
          'text-font': ['Noto Sans Bold'],
          'text-size': textSize,
          'text-anchor': 'bottom',
          'text-offset': [0, offset],
          'symbol-sort-key': ['get', 'order'],
        },
        paint: { 'text-color': textColor },
      });
      m.addLayer(tag('blanks', 12, '#17212b', -1.3, false));
      m.addLayer({
        id: 'names', type: 'symbol', source: 'stations',
        layout: {
          'text-field': ['format', ['get', 'name'], {}, ['get', 'break'], {}, ['image', ['get', 'coin']], { 'vertical-align': 'center' }, ['get', 'pot'], { 'text-color': colors.pot, 'text-font': ['literal', ['Noto Sans Bold']], 'font-scale': 1.2 }, ['get', 'quietPot'], { 'text-color': colors.quiet, 'font-scale': 0.9 }, ['get', 'flag'], { 'text-color': colors.unconfirmed, 'font-scale': 0.85 }],
          'text-font': ['Noto Sans Regular'],
          'text-size': 13,
          'text-max-width': 9,
          'text-anchor': 'top',
          'text-offset': [0, 0.7],
          'symbol-sort-key': ['get', 'order'],
        },
        paint: { 'text-color': colors.name, 'text-halo-color': colors.halo, 'text-halo-width': 1.5 },
      });
      m.addLayer(tag('prices', 16, ['match', ['get', 'state'], 'cheapest', '#17212b', '#ffffff'], -1, true));
      ready.current = true;
      draw();
      report();
    });

    const report = () => {
      const b = m.getBounds();
      const { lng, lat } = m.getCenter();
      latest.current.onMove([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], { center: [lng, lat], zoom: m.getZoom() });
    };
    m.on('moveend', report);
    m.on('click', (e) => {
      // A shaded area opens up to where its stations show. Dots are small, so a near miss counts.
      const near = 12;
      const [area] = [
        ...m.queryRenderedFeatures(e.point, { layers: ['activity'] }),
        ...m.queryRenderedFeatures([[e.point.x - near, e.point.y - near], [e.point.x + near, e.point.y + near]], { layers: ['activity-dots'] }),
      ];
      if (area) {
        const { west, south, east, north } = area.properties as Record<string, number>;
        m.fitBounds([west!, south!, east!, north!], { padding: 48 });
        return;
      }
      // A finger is wider than a marker, so take the closest one nearby.
      const r = 14;
      const hits = m.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], {
        layers: LAYERS,
      });
      const away = (f: (typeof hits)[number]) => {
        const p = m.project((f.geometry as GeoJSON.Point).coordinates as LonLat);
        return Math.hypot(p.x - e.point.x, p.y - e.point.y);
      };
      const id = hits.sort((a, b) => away(a) - away(b))[0]?.properties.id as string | undefined;
      if (id !== undefined) latest.current.onSelect(id);
    });
    for (const layer of [...LAYERS, 'activity', 'activity-dots']) {
      m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
    }
    return () => {
      ready.current = false;
      view.current = { center: m.getCenter(), zoom: m.getZoom() };
      m.remove();
    };
  }, [dark]);

  useEffect(draw, [marks, line, selectedId, activity]);

  // An open station takes the lower part of the screen, so the map gets shorter. Keep the chosen station in what is left.
  useEffect(() => {
    if (!selectedId) return;
    const timer = setTimeout(() => {
      const m = map.current;
      const mark = latest.current.marks.find((k) => k.id === selectedId);
      if (!m || !mark) return;
      m.resize();
      const p = m.project([mark.lon, mark.lat]);
      const { clientWidth: w, clientHeight: h } = m.getContainer();
      const margin = 40;
      if (p.x < margin || p.y < margin || p.x > w - margin || p.y > h - margin) m.easeTo({ center: [mark.lon, mark.lat], duration: 300 });
    }, 50);
    return () => clearTimeout(timer);
  }, [selectedId]);
  useEffect(showTrucks, [trucks]);
  useEffect(showBounties, [bounties]);

  useEffect(() => {
    if (!focus || focus.length === 0) return;
    // The app is showing something else, such as a station or a place found by search.
    follower.current?.stopFollowing();
    if (focus.length === 1) {
      map.current?.jumpTo({ center: focus[0]!, zoom: Math.max(map.current.getZoom(), 13) });
      return;
    }
    const lons = focus.map((p) => p[0]);
    const lats = focus.map((p) => p[1]);
    map.current?.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { padding: 64, maxZoom: 13, animate: false });
  }, [focus]);

  useEffect(() => {
    if (start) map.current?.jumpTo({ center: start, zoom: 12 });
  }, [start]);

  useEffect(() => {
    if (!pin || !map.current) return;
    follower.current?.stopFollowing();
    const element = document.createElement('div');
    element.className = 'place-pin';
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', pin.label);
    element.title = pin.label;
    // MapLibre moves the marker with an inline transform, so the turned shape sits inside it.
    element.appendChild(document.createElement('span')).className = 'place-pin-shape';
    const marker = new Marker({ element, anchor: 'bottom' }).setLngLat(pin.at).addTo(map.current);
    return () => { marker.remove(); };
  }, [pin]);

  useEffect(() => {
    if (!line || line.length === 0) return;
    follower.current?.stopFollowing(); // a route is shown
    const lons = line.map((p) => p[0]);
    const lats = line.map((p) => p[1]);
    const min = (n: number[]) => n.reduce((a, b) => Math.min(a, b));
    const max = (n: number[]) => n.reduce((a, b) => Math.max(a, b));
    map.current?.fitBounds([min(lons), min(lats), max(lons), max(lats)], { padding: 48, animate: false });
  }, [line]);

  return <div ref={container} className="map" role="region" aria-label="Map of stations" />;
}

/** An area's shade, and the box a tap on it zooms to */
function cellProperties({ id, outline, shade }: ActivityCell) {
  const lons = outline.map((p) => p[0]);
  const lats = outline.map((p) => p[1]);
  return { id, shade, west: Math.min(...lons), south: Math.min(...lats), east: Math.max(...lons), north: Math.max(...lats) };
}

function toCells(activity: ActivityView | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (activity?.cells ?? []).map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [cell.outline] },
      properties: cellProperties(cell),
    })),
  };
}

function toCellDots(activity: ActivityView | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (activity?.cells ?? []).map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: cell.center },
      properties: cellProperties(cell),
    })),
  };
}

function toFeatures(marks: Mark[], selectedId: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: marks.map(({ lon, lat, ...properties }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { ...properties, selected: properties.id === selectedId },
    })),
  };
}

/** A semi truck from the side, as on the button that turns truck mode on and off */
const TRUCK = '<svg viewBox="0 0 32 24" width="26" height="20" fill="currentColor" aria-hidden="true"><path d="M1 4.5h18.5v11.5H1z"/><path fill-rule="evenodd" d="M21 6.5h4.7a1.5 1.5 0 0 1 1.3.8l2.2 4.2 1.3.7a1 1 0 0 1 .5.9V17H21zM23 8.5V12h4.2l-1.8-3.5z"/><path d="M2 17h28.5v1H2z"/><circle cx="6" cy="18.5" r="2.5"/><circle cx="11.5" cy="18.5" r="2.5"/><circle cx="26" cy="18.5" r="2.5"/></svg>';

/** The reward coin, as on the button that shows only stations with rewards */
function coinIcon(): string {
  const look = COIN_LOOKS.gold;
  const middle = COIN_BOX / 2;
  const rings = COIN_RINGS.map(({ r, part }) => `<circle cx="${middle}" cy="${middle}" r="${r}" fill="${look[part]}"/>`).join('');
  return `<svg viewBox="0 0 ${COIN_BOX} ${COIN_BOX}" width="22" height="22" aria-hidden="true">${rings}<polygon points="${COIN_BOLT.join(' ')}" fill="${look.bolt}"/></svg>`;
}

/** The button that goes to where the device is, looking like MapLibre's own */
function locateControl(onAdd: (button: HTMLButtonElement) => void): IControl {
  const group = document.createElement('div');
  group.className = 'maplibregl-ctrl maplibregl-ctrl-group';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'maplibregl-ctrl-geolocate';
  button.title = 'Find my location';
  button.setAttribute('aria-label', 'Find my location');
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = '<span class="maplibregl-ctrl-icon" aria-hidden="true"></span>';
  group.append(button);
  return { onAdd: () => { onAdd(button); return group; }, onRemove: () => group.remove() };
}

/** A button that turns a mode on and off, stacked with the map's own buttons so it looks and moves like them. */
function toggleControl(icon: string, label: string, onAdd: (button: HTMLButtonElement) => void): IControl {
  const group = document.createElement('div');
  group.className = 'maplibregl-ctrl maplibregl-ctrl-group trucks-control';
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon;
  group.append(button);
  return {
    onAdd: () => {
      onAdd(button);
      return group;
    },
    onRemove: () => group.remove(),
  };
}
