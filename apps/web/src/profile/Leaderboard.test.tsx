import { render, screen } from '@testing-library/react';
import { Leaderboard } from './Leaderboard.js';

const key = (n: number) => n.toString(16).padStart(64, '0');
const serve = (leaders: object[]) =>
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.includes('/leaderboard') ? leaders : { name: null }));
const people = (count: number) => Array.from({ length: count }, (_, i) => ({ pubkey: key(i + 1), points: 1300 - i, accepted: 1 }));

test('shows the top ten, and your own place further down', async () => {
  serve(people(14));
  render(<Leaderboard pubkey={key(13)} />);
  const rows = await screen.findAllByRole('listitem');
  expect(rows).toHaveLength(11);
  expect(rows[0]!.textContent).toMatch(/^1npub1.*1,300 points$/);
  expect(rows[10]!.textContent).toMatch(/^13npub1.*\(you\)1,288 points$/);
  expect(rows[10]!.getAttribute('aria-current')).toBe('true');
});

test('someone already in the top ten is not listed twice, and people without points not at all', async () => {
  serve([...people(3), { pubkey: key(9), points: 0, accepted: 1 }]);
  render(<Leaderboard pubkey={key(2)} />);
  expect(await screen.findAllByRole('listitem')).toHaveLength(3);
  expect(screen.getAllByText(/\(you\)/)).toHaveLength(1);
});

test('with nobody on it, nothing is shown', async () => {
  serve([]);
  const { container } = render(<Leaderboard pubkey={key(1)} />);
  await new Promise((r) => setTimeout(r, 20));
  expect(container.textContent).toBe('');
});
