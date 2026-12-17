import { parseBountyList } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { finalizeEvent, generateSecretKey, type Event } from 'nostr-tools/pure';
import type { Identity } from '../identity/identity.js';
import { getLists, setLists } from './lists.js';
import { WatchLists } from './WatchLists.js';
import { WatchPicker } from './WatchPicker.js';

const sent: Event[] = [];
vi.mock('../api/client.js', () => ({
  getScorer: async () => ({ pubkey: 'f'.repeat(64), rules: 'v2' }),
  getStationsById: async (ids: string[]) => ({ data: ids.map((id) => view(id)) }),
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
