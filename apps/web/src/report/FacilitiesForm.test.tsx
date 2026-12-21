import type { StationView } from '@openfumes/scorer/views';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FacilitiesForm } from './FacilitiesForm.js';

const station: StationView = {
  id: 'osm:node/1', name: 'Pilot', brand: 'Pilot', lat: 38.5, lon: -89.8, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
  facilities: { trucks: false, store: true }, facilitySuggestions: [{ facility: 'def', has: true, by: 'someone' }],
};
function setup(trucks = false, left = 0) {
  const onSend = vi.fn(async () => ({ left }));
  const onDone = vi.fn();
  render(<FacilitiesForm station={station} mine={new Set(['me'])} trucks={trucks} onSend={onSend} onDone={onDone} />);
  return { onSend, onDone, user: userEvent.setup() };
}
const tile = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}:`) });
const sections = () => screen.getAllByRole('group').map((g) => g.querySelector('legend')?.textContent);

test('starts from what is known, and a tap goes here, not here, not sure', async () => {
  const { user } = setup();
  expect(tile('Store').getAttribute('aria-label')).toBe('Store: here');
  expect(tile('Semi trucks').getAttribute('aria-label')).toBe('Semi trucks: not here');
  const air = tile('Air');
  expect(air.getAttribute('aria-label')).toBe('Air: not sure');
  for (const says of ['here', 'not here', 'not sure']) {
    await user.click(air);
    expect(air.getAttribute('aria-label')).toBe(`Air: ${says}`);
  }
});

test('sends only the changes', async () => {
  const { user, onSend, onDone } = setup();
  await user.click(tile('Air'));
  await user.click(tile('Semi trucks')); // not here, then not sure: says nothing
  await user.click(tile('Showers'));
  await user.click(tile('Showers')); // not here
  expect(tile('Air').className).toContain('changed');
  await user.click(screen.getByRole('button', { name: 'Send 2 changes' }));
  expect(onSend).toHaveBeenCalledWith({ air: true, showers: false });
  expect(onDone).toHaveBeenCalledWith(expect.stringContaining('once two drivers agree'));
});

test('asks for a change before sending, and can be closed', async () => {
  const { user, onSend, onDone } = setup();
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(screen.getByRole('alert').textContent).toBe('Tap what you have seen here first.');
  expect(onSend).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onDone).toHaveBeenCalledWith(null);
});

test('what trucks need comes last, or first in truck mode', () => {
  setup();
  expect(sections()).toEqual(['Fuels', 'At the station', 'Paying', 'For trucks']);
});

test('in truck mode what trucks need comes first', () => {
  setup(true);
  expect(sections()).toEqual(['For trucks', 'Fuels', 'At the station', 'Paying']);
  expect(within(screen.getAllByRole('group')[1]!).getByText('A driver says yes')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'OpenStreetMap' })).toBeTruthy();
});

test("confirming a chain's truck stop starts with semi trucks marked here, so one tap sends it", async () => {
  const onSend = vi.fn(async () => ({ left: 0 }));
  const chained: StationView = { ...station, facilities: { trucks: true, store: true }, trucksFrom: 'chain', chain: { name: "Love's" } };
  render(<FacilitiesForm station={chained} mine={new Set(['me'])} trucks onSend={onSend} onDone={vi.fn()} confirmTrucks />);
  expect(tile('Semi trucks').getAttribute('aria-label')).toBe('Semi trucks: here');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(onSend).toHaveBeenCalledWith({ trucks: true });
});

test("the pencil does not count a chain's list as a driver's answer", () => {
  const chained: StationView = { ...station, facilities: { trucks: true }, facilitySuggestions: [], trucksFrom: 'chain', chain: { name: 'CAT Scale' } };
  render(<FacilitiesForm station={chained} mine={new Set(['me'])} trucks onSend={vi.fn()} onDone={vi.fn()} />);
  expect(tile('Semi trucks').getAttribute('aria-label')).toBe('Semi trucks: not sure');
  expect(within(tile('Semi trucks')).getByText('The CAT Scale list says yes')).toBeTruthy();
});
