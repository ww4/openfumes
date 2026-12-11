import type { StationView } from '@openfumes/scorer/views';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FacilitiesForm } from './FacilitiesForm.js';

const station: StationView = {
  id: 'osm:node/1', name: 'Pilot', brand: 'Pilot', lat: 38.5, lon: -89.8, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
  facilities: { trucks: false }, facilitySuggestions: [{ facility: 'def', has: true, by: 'someone' }, { facility: 'atm', has: false, by: 'me' }],
};
async function setup(left = 0) {
  const onSend = vi.fn(async () => ({ left }));
  const user = userEvent.setup();
  render(<FacilitiesForm station={station} mine={new Set(['me'])} onSend={onSend} />);
  await user.click(screen.getByRole('button', { name: 'Add or correct what is here' }));
  const choose = (what: RegExp, answer: string) => user.click(within(screen.getByRole('group', { name: what })).getByLabelText(answer));
  return { onSend, user, choose };
}

test('sends only what was answered', async () => {
  const { onSend, user, choose } = await setup();
  await choose(/Room for semi trucks/, 'Yes');
  await choose(/Showers/, 'No');
  await choose(/Car wash/, 'No');
  await choose(/Car wash/, 'No'); // taken back
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(onSend).toHaveBeenCalledWith({ trucks: true, showers: false });
  expect(screen.getByRole('status').textContent).toContain('once two drivers agree');
});

test('says what is known, and who said it', async () => {
  await setup();
  expect(screen.getByRole('group', { name: /Room for semi trucks.*Now: no/ })).toBeTruthy();
  expect(screen.getByRole('group', { name: /DEF.*One driver says yes/ })).toBeTruthy();
  expect(screen.getByRole('group', { name: /ATM.*You said no/ })).toBeTruthy();
});

test('asks for an answer, and tells where the answers go', async () => {
  const { onSend, user } = await setup();
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(screen.getByRole('alert').textContent).toBe('Choose Yes or No for at least one.');
  expect(onSend).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'OpenStreetMap' })).toBeTruthy();
});
