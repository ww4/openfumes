import { render, screen } from '@testing-library/react';
import { BountyList } from './BountyList.js';

const paid = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock('../api/client.js', () => ({ getPaidRewards: async () => ({ data: paid.value }) }));
const show = () => render(<BountyList bounties={[]} here={null} isDevice={false} fuel="regular" onSelect={() => {}} onReport={() => {}} />);

test('shows the rewards that were paid, below the open ones', async () => {
  paid.value = { count: 12, sats: 1260, recent: [{ id: 'c1', stationName: 'Hess', address: 'Main Street, Springfield', sats: 21, paidAt: Date.now() / 1000 - 7200 }] };
  show();
  const list = await screen.findByRole('region', { name: 'Rewards paid' });
  expect(list.textContent).toMatch(/12 rewards paid so far, 1,260 sats in all/);
  expect(list.textContent).toMatch(/21 sats at Hess\s*Main Street, Springfield/);
});

test('says nothing about paid rewards while there are none', async () => {
  paid.value = { count: 0, sats: 0, recent: [] };
  show();
  await Promise.resolve();
  expect(screen.queryByText('Rewards paid')).toBeNull();
});
