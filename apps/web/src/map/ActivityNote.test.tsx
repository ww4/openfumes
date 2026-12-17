import { render, screen } from '@testing-library/react';
import { ActivityNote } from './ActivityNote.js';

test('says how far back the shaded areas look', () => {
  render(<ActivityNote days={30} />);
  expect(screen.getByRole('status').textContent).toBe('Prices from the last 30 daysFewerMoreTap an area to zoom in');
});
