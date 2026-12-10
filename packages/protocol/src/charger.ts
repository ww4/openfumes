/** Plugs on public chargers, by the names used in the app's files and API. NACS is the plug Tesla introduced. */
export const PLUGS = ['ccs', 'nacs', 'j1772', 'chademo'] as const;
export type Plug = (typeof PLUGS)[number];

export const PLUG_NAMES: Record<Plug, string> = { ccs: 'CCS', nacs: 'NACS (Tesla)', j1772: 'J1772', chademo: 'CHAdeMO' };

/** Direct-current chargers start around here. Below it, a stop takes hours. */
export const FAST_KW = 50;

/** `afdc:123`, the id in the US Department of Energy's station list */
export type ChargerId = string;

export interface Port {
  plug: Plug;
  /** The most power it gives, when known */
  kw: number | null;
  fast: boolean;
  count: number;
}

/** What charging costs. `text` is what the operator says; the rest is filled in only when that is simple. */
export interface ChargePrice {
  text: string;
  free: boolean;
  /** Thousandths of a dollar */
  perKwh: number | null;
  perHour: number | null;
}

export interface Charger {
  id: ChargerId;
  name: string;
  /** Null when it belongs to no network */
  network: string | null;
  address: string;
  lat: number;
  lon: number;
  /** Opening hours and who may use it, as the list gives them */
  hours: string | null;
  /** Reserved for customers of the place it stands at */
  customersOnly: boolean;
  teslaOnly: boolean;
  ports: Port[];
  price: ChargePrice | null;
}

export function isChargerId(s: string): s is ChargerId {
  return /^afdc:[1-9][0-9]*$/.test(s);
}

export function isPlug(s: string | undefined): s is Plug {
  return (PLUGS as readonly (string | undefined)[]).includes(s);
}
