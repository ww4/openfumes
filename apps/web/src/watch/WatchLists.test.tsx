import { parseBountyList } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { finalizeEvent, generateSecretKey, type Event } from 'nostr-tools/pure';
import type { Identity } from '../identity/identity.js';
import { getLists, setLists, type WatchList } from './lists.js';
import { namesOf, rewardWarning } from './onlinePrices.js';
import { WatchLists } from './WatchLists.js';
import { WatchPicker } from './WatchPicker.js';

const sent: Event[] = [];
/** How the server answers for the stations of a list. By default, it knows them all and none has its prices online. */
const server = vi.hoisted(() => ({ stations: null as null | ((ids: string[]) => Promise<unknown[]>) }));
vi.mock('../api/client.js', () => ({
  getScorer: async () => ({ pubkey: 'f'.repeat(64), rules: 'v2' }),
  getStationsById: async (ids: string[]) => ({ data: server.stations ? await server.stations(ids) : ids.map((id) => view(id)) }),
}));
vi.mock('../outbox/publish.js', async (original) => ({
  ...(await original<object>()),
  publishNow: async (event: Event) => void sent.push(event),
}));

const view = (id: string, over: Partial<StationView> = {}): StationView => ({
  id: id as StationView['id'], name: `Stop ${id.slice(-1)}`, brand: null, lat: 38.5, lon: -84.8, prices: [], pumps: [], estimate: {}, potSats: 0, verifiedSats: 0,
  pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [], ...over,
});
const key = generateSecretKey();
const identity = { pubkey: 'a'.repeat(64), sign: async (t) => finalizeEvent(t, key) } as Identity;
const props = {
  identity, fuel: 'regular' as const, mapStations: [view('osm:node/1'), view('osm:node/2')], routeStations: [], walletConnected: true,
  onShowStation: vi.fn(), onReport: vi.fn(),
};

beforeEach(() => {
  setLists([]);
  sent.length = 0;
  server.stations = null;
});

test('a new list takes the stations on the map, and stays on the device', async () => {
  const user = userEvent.setup();
  render(<WatchLists {...props} />);
  await user.type(screen.getByLabelText('New list'), 'Commute');
  await user.click(screen.getByRole('button', { name: 'Create list' }));
  await user.click(screen.getByRole('button', { name: 'Add the 2 stations on the map' }));
  expect(await screen.findByText('Added 2 stations.')).toBeTruthy();
  expect(getLists()[0]).toMatchObject({ name: 'Commute', stations: [{ id: 'osm:node/1' }, { id: 'osm:node/2' }], reward: { on: false } });
  expect(sent).toEqual([]);
});

test('turning a reward on says what becomes public, and sends the stations but never the name', async () => {
  const user = userEvent.setup();
  setLists([{ id: 'abc', name: 'Commute', stations: [{ id: 'osm:node/1', name: 'Stop 1', lat: 38.5, lon: -84.8 }], reward: { on: false, capSats: 2100, since: null, sentAt: 0 } }]);
  render(<WatchLists {...props} />);
  await user.click(screen.getByRole('button', { name: /Commute/ }));
  await user.clear(screen.getByLabelText('Spend at most this many sats a month'));
  await user.type(screen.getByLabelText('Spend at most this many sats a month'), '500');
  await user.click(screen.getByRole('button', { name: 'Turn on a reward' }));
  expect(screen.getByText(/the stations on this list are public/)).toBeTruthy();
  expect(sent).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Turn it on' }));
  expect(await screen.findByText(/The reward is on/)).toBeTruthy();
  const parsed = parseBountyList(sent[0]!);
  expect(parsed.ok && parsed.value).toMatchObject({ d: 'abc', stations: ['osm:node/1'], startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * 86_400, capSats: 500 });
  expect(JSON.stringify(sent[0])).not.toContain('Commute');

  // Renaming does not need the server. Taking it off does.
  await user.type(screen.getByLabelText('Name'), ' home');
  expect(sent).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Turn the reward off' }));
  const off = parseBountyList(sent[1]!);
  expect(off.ok && off.value.stations).toEqual([]);
  expect(sent[1]!.created_at).toBeGreaterThan(sent[0]!.created_at);
});

test('amounts are checked, and the suggested ones explained', async () => {
  const user = userEvent.setup();
  render(<WatchLists {...props} />);
  expect(screen.getByText(/gets 21 sats, 10 more for each day after that, up to 210 at one station/)).toBeTruthy();
  await user.clear(screen.getByLabelText('Most at one station, in sats'));
  await user.type(screen.getByLabelText('Most at one station, in sats'), '10');
  expect(screen.getByRole('alert').textContent).toMatch(/cannot be less than the reward it starts with/);
});

test('a station is put on a list, and taken off, from its page', async () => {
  const user = userEvent.setup();
  render(<WatchPicker station={view('osm:node/7')} identity={identity} onClose={vi.fn()} />);
  await user.type(screen.getByLabelText('Name your first list'), 'Trip');
  await user.click(screen.getByRole('button', { name: 'Add to new list' }));
  const box = screen.getByRole('checkbox', { name: /Trip/ });
  expect((box as HTMLInputElement).checked).toBe(true);
  await user.click(box);
  expect(getLists()[0]!.stations).toEqual([]);
});

const online = (id: string, name: string) => view(id, { name, pricePage: { chain: name, site: 'example.com', url: 'https://example.com/' + id } });
const listOf = (stations: StationView[], on = false): WatchList => ({
  id: 'abc', name: 'Commute', stations: stations.map(({ id, name, lat, lon }) => ({ id, name, lat, lon })), reward: { on, capSats: 2100, since: on ? 1 : null, sentAt: 0 },
});
/** Open the list with these stations, up to the notice before its reward is turned on */
async function beforeTurningOn(stations: StationView[]) {
  const user = userEvent.setup();
  setLists([listOf(stations)]);
  render(<WatchLists {...props} />);
  await user.click(screen.getByRole('button', { name: /Commute/ }));
  await user.click(screen.getByRole('button', { name: 'Turn on a reward' }));
  expect(screen.getByRole('button', { name: 'Turn it on' })).toBeTruthy();
  return user;
}

test('before a reward is on, says which stations of the list have their prices online, and those can be taken off', async () => {
  const all = [online('osm:node/1', 'Wawa'), view('osm:node/2'), online('osm:node/3', 'GetGo'), view('osm:node/4')];
  server.stations = async (ids) => all.filter((s) => ids.includes(s.id));
  const user = await beforeTurningOn(all);
  expect(await screen.findByText('2 of these 4 stations post prices online: Wawa and GetGo. Someone could copy a price from there to earn the reward. You can take them off the list first.')).toBeTruthy();
  await user.click(screen.getByText('Remove stations'));
  const wawa = screen.getByText('(posts prices online)', { selector: 'li:first-child *' }).closest('li')!;
  expect(wawa.textContent).toContain('Wawa');
  await user.click(within(wawa).getByRole('button', { name: 'Remove' }));
  expect(await screen.findByText(/^1 of these 3 stations posts prices online: GetGo\. .* You can take it off the list first\.$/)).toBeTruthy();
});

test('says nothing of prices online when no station has them there', async () => {
  await beforeTurningOn([view('osm:node/1')]);
  await screen.findByText('No price yet', { exact: false });
  expect(screen.queryByText(/prices online/)).toBeNull();
});

test('says nothing of prices online while the stations are on their way, or did not come', async () => {
  let fail = () => {};
  server.stations = () => new Promise((_, reject) => { fail = () => reject(new TypeError('Failed to fetch')); });
  await beforeTurningOn([online('osm:node/1', 'Wawa')]);
  expect(screen.queryByText(/prices online/)).toBeNull();
  fail();
  expect(await screen.findByText(/server did not answer/)).toBeTruthy();
  expect(screen.queryByText(/prices online/)).toBeNull();
});

test('does not count with the old stations while those of a changed list are on their way', async () => {
  const first = online('osm:node/9', 'Wawa');
  server.stations = async () => [first];
  const user = await beforeTurningOn([first]);
  expect(await screen.findByText('The station on this list posts prices online: Wawa. Someone could copy a price from there to earn the reward.')).toBeTruthy();
  server.stations = () => new Promise(() => {});
  await user.click(screen.getByRole('button', { name: 'Add the 2 stations on the map' }));
  expect(await screen.findByText('Added 2 stations.')).toBeTruthy();
  expect(screen.queryByText(/prices online:/)).toBeNull();
});

test('a long list of names is cut short, and a chain is named once', () => {
  const chain = ['1', '2', '3'].map((n) => online(`osm:node/${n}`, 'Marathon'));
  const others = ['Wawa', 'GetGo', 'ARCO', "Love's", 'Maverik'].map((name, i) => online(`osm:node/1${i}`, name));
  expect(namesOf(chain)).toBe('Marathon (3)');
  expect(namesOf([...chain, ...others.slice(0, 4)])).toBe("Marathon (3), Wawa, GetGo, ARCO and Love's");
  expect(namesOf([...chain, ...others])).toBe('Marathon (3), Wawa, GetGo, ARCO and 2 more');
  expect(rewardWarning(chain, 3)).toMatch(/^All 3 stations on this list post prices online: Marathon \(3\)\./);
});

test('says so beside the add buttons too, once the list pays a reward', async () => {
  const user = userEvent.setup();
  const mapStations = [online('osm:node/1', 'Wawa'), view('osm:node/2')];
  const note = '1 station you can add here posts prices online: Wawa. Someone could copy a price from there to earn the reward.';
  setLists([listOf([view('osm:node/5')])]);
  // The same station is along the route, and counts once.
  render(<WatchLists {...props} mapStations={mapStations} routeStations={mapStations} />);
  await user.click(screen.getByRole('button', { name: /Commute/ }));
  expect(screen.queryByText(note)).toBeNull();
  act(() => setLists([listOf([view('osm:node/5')], true)]));
  expect(screen.getByText(note)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Add the 2 stations on the map' }));
  expect(await screen.findByText('Added 2 stations.')).toBeTruthy();
  expect(screen.queryByText(note)).toBeNull();
});

test('says so where one station is put on lists, if one of them pays a reward, and does not stop it', async () => {
  const user = userEvent.setup();
  const note = 'Wawa posts prices for this station online. If a list has a reward on, someone could copy a price from there to earn it.';
  setLists([listOf([])]);
  const { rerender } = render(<WatchPicker station={online('osm:node/1', 'Wawa')} identity={identity} onClose={vi.fn()} />);
  expect(screen.queryByText(note)).toBeNull();
  act(() => setLists([listOf([], true)]));
  expect(screen.getByText(note)).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: /Commute/ }));
  expect(getLists()[0]!.stations).toMatchObject([{ id: 'osm:node/1' }]);
  rerender(<WatchPicker station={view('osm:node/2')} identity={identity} onClose={vi.fn()} />);
  expect(screen.queryByText(/prices/, { selector: '.notice' })).toBeNull();
});
