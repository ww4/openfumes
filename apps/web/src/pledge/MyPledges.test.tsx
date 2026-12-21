import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Identity } from '../identity/identity.js';
import { MyPledges } from './MyPledges.js';

const station = { id: 'osm:node/1', name: 'Shell on Main', lat: 38.5, lon: -84.8 };
vi.mock('../api/client.js', () => ({
  getPledges: async () => ({
    data: [
      { id: 'p1', sats: 21, fuel: 'regular', expiresAt: 1_800_000_000, station },
      { id: 'p2', sats: 50, fuel: null, expiresAt: 1_800_000_000, station: null },
      { id: 'p3', sats: 300, fuel: null, facility: 'trucks', expiresAt: 1_800_000_000, station: { ...station, id: 'osm:node/2', name: 'Exit 12 Plaza' } },
    ],
  }),
}));

test('each pledge names its station, and opens it', async () => {
  const onShowStation = vi.fn();
  render(<MyPledges identity={{ pubkey: 'a'.repeat(64) } as Identity} onShowStation={onShowStation} />);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Shell on Main' }));
  expect(onShowStation).toHaveBeenCalledWith(station);
  expect(screen.getByText(/no longer on the map/)).toBeTruthy();
  expect(document.body.textContent).toMatch(/300 sats for an answer on whether semis can fill up at/);
});
