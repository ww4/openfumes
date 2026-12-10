import type { Charger, Port } from '@openfumes/protocol';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, NOW, recorder, reference, station } from './testing.js';
import type { ChargerRouteView } from './views.js';

const slow: Port = { plug: 'j1772', kw: 6.5, fast: false, count: 2 };
const ccs: Port = { plug: 'ccs', kw: 350, fast: true, count: 4 };
const charger = (n: number, lon: number, ports: Port[], lat = 38.5): Charger => ({
  id: `afdc:${n}`, name: `Charger ${n}`, network: null, address: '', lat, lon, hours: null, customersOnly: false, teslaOnly: false, ports, price: null,
});

function setup(chargers?: Charger[]) {
  const db = openDb(':memory:');
  const ctx = context([station('osm:node/1')]);
  const api = buildApi({
    scorer: new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW }), db, stations: ctx.stations, reference, now: () => NOW,
    ...(chargers && { chargers: new Map(chargers.map((c) => [c.id, c])) }),
    router: { credit: 'Planner', find: async () => ({ distanceM: 87000, durationS: 3600, line: [[-90, 38.5], [-89, 38.5]] }) },
  });
  const ids = async (query: string) => (await api.inject(`/v1/chargers?bbox=-90,38,-89,39${query}`)).json<Charger[]>().map((c) => c.id);
  const route = async (body: object = {}) =>
    (await api.inject({ method: 'POST', url: '/v1/route/chargers', payload: { from: [-90, 38.5], to: [-89, 38.5], ...body } })).json<ChargerRouteView>();
  return { api, ids, route };
}

test('lists chargers in an area, fast ones first, and filters by plug and speed', async () => {
  const s = setup([charger(1, -89.5, [slow]), charger(2, -89.9, [ccs, slow]), charger(3, -89.6, [{ ...slow, plug: 'ccs' }]), charger(4, -95, [ccs])]);
  expect(await s.ids('')).toEqual(['afdc:2', 'afdc:1', 'afdc:3']);
  expect(await s.ids('&plug=ccs')).toEqual(['afdc:2', 'afdc:3']);
  expect(await s.ids('&plug=j1772')).toEqual(['afdc:2', 'afdc:1']);
  // Both must be true of the same port: charger 2 is fast, but not on this plug.
  expect(await s.ids('&plug=j1772&fast=1')).toEqual([]);
});

test('refuses an unknown plug and an area that is too large', async () => {
  const { api } = setup([]);
  expect((await api.inject('/v1/chargers?bbox=-90,38,-89,39&plug=usb')).statusCode).toBe(400);
  expect((await api.inject('/v1/chargers?bbox=-95,38,-89,39')).json()).toMatchObject({ message: 'Zoom in' });
  expect((await api.inject('/v1/chargers')).statusCode).toBe(400);
});

test('lists chargers along a route in driving order', async () => {
  const s = setup([charger(1, -89.2, [ccs]), charger(2, -89.8, [slow]), charger(3, -89.5, [ccs], 38.6)]);
  expect((await s.route()).chargers.map((c) => c.id)).toEqual(['afdc:2', 'afdc:1']);
  expect((await s.route()).credit).toBe('Planner');
  expect((await s.route({ fast: true })).chargers.map((c) => c.id)).toEqual(['afdc:1']);
  expect((await s.route({ plug: 'nacs' })).chargers).toEqual([]);
});

test('with too many on a route, slower ones are left out and it says so', async () => {
  const many = Array.from({ length: 600 }, (_, i) => charger(i, -90 + i / 600, [i % 3 === 0 ? ccs : slow]));
  const { chargers, cut } = await setup(many).route();
  expect(cut).toBe(true);
  expect(chargers).toHaveLength(500);
  expect(chargers.filter((c) => c.ports[0]!.fast)).toHaveLength(200);
  expect(chargers.map((c) => c.alongM)).toEqual([...chargers.map((c) => c.alongM)].sort((a, b) => a - b));
});

test('without a charger list there are none, and everything else works', async () => {
  expect(await setup().ids('')).toEqual([]);
});
