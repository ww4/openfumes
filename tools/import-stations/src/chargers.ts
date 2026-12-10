import { FAST_KW, type Charger, type ChargePrice, type Plug, type Port } from '@openfumes/protocol';
import { NETWORKS } from './networks.js';

/** The parts used of one record in the federal list. https://developer.nlr.gov/docs/transportation/alt-fuel-stations-v1/all/ */
export interface AfdcStation {
  id: number;
  fuel_type_code: string;
  status_code: string;
  access_code: string;
  station_name: string;
  street_address: string | null;
  city: string | null;
  state: string | null;
  latitude: number | null;
  longitude: number | null;
  access_days_time: string | null;
  restricted_access: boolean | null;
  ev_network: string | null;
  ev_pricing: string | null;
  ev_charging_units: { charging_level: string; connectors: Record<string, { power_kw: number | null; port_count: number }> }[] | null;
}

/** Household sockets and heavy trucks' plugs are left out. */
const PLUG_OF: Record<string, Plug> = { J1772COMBO: 'ccs', TESLA: 'nacs', J1772: 'j1772', CHADEMO: 'chademo' };

/** Turn the federal list into the app's chargers: open to the public, working, with a plug that cars use. */
export function toChargers(stations: AfdcStation[]): Charger[] {
  return stations.flatMap((s) => {
    if (s.fuel_type_code !== 'ELEC' || s.status_code !== 'E' || s.access_code !== 'public') return [];
    if (s.latitude === null || s.longitude === null) return [];
    const ports = toPorts(s.ev_charging_units ?? []);
    if (ports.length === 0) return [];
    const hours = s.access_days_time?.trim() || null;
    const network = s.ev_network && s.ev_network !== 'Non-Networked' ? (NETWORKS[s.ev_network] ?? s.ev_network) : null;
    return [{
      id: `afdc:${s.id}`,
      name: s.station_name.trim(),
      network,
      address: [s.street_address, s.city, s.state].map((part) => part?.trim()).filter(Boolean).join(', '),
      lat: s.latitude,
      lon: s.longitude,
      hours,
      customersOnly: s.restricted_access === true,
      teslaOnly: /teslas only/i.test(hours ?? ''),
      ports,
      price: readPrice(s.ev_pricing),
    }];
  });
}

/** One line per plug and power, strongest first. */
function toPorts(units: NonNullable<AfdcStation['ev_charging_units']>): Port[] {
  const ports = new Map<string, Port>();
  for (const { charging_level, connectors } of units) {
    for (const [code, { power_kw, port_count }] of Object.entries(connectors)) {
      const plug = PLUG_OF[code];
      if (!plug || port_count === 0) continue;
      const fast = charging_level === 'dc_fast' || (power_kw ?? 0) >= FAST_KW;
      const key = `${plug} ${power_kw} ${fast}`;
      const port = ports.get(key) ?? { plug, kw: power_kw, fast, count: 0 };
      port.count += port_count;
      ports.set(key, port);
    }
  }
  return [...ports.values()].sort((a, b) => Number(b.fast) - Number(a.fast) || (b.kw ?? 0) - (a.kw ?? 0) || b.count - a.count);
}

const AMOUNT = String.raw`\$(\d+(?:\.\d+)?|\.\d+)`;
const PER_KWH = new RegExp(`^${AMOUNT} ?(?:/|per) ?kwh(?: energy fee)?\\.?$`, 'i');
const PER_HOUR = new RegExp(`^${AMOUNT} ?(?:/|per) ?(?:hour|hr)\\.?$`, 'i');

/**
 * The price an operator gives is free text. Only the plain forms are read as amounts, because half understanding one,
 * such as a price that changes at 4 pm, would show a driver the wrong price.
 */
export function readPrice(text: string | null): ChargePrice | null {
  const clean = text?.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const mills = (pattern: RegExp) => {
    const amount = pattern.exec(clean)?.[1];
    return amount === undefined ? null : Math.round(Number(amount) * 1000);
  };
  const perKwh = mills(PER_KWH);
  const perHour = mills(PER_HOUR);
  const free = /^free[.!]?$/i.test(clean) || perKwh === 0 || perHour === 0;
  return { text: clean, free, perKwh: perKwh || null, perHour: perHour || null };
}
