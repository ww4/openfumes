import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { followDevice, useDark } from '../theme.js';
import { Appearance } from './Appearance.js';

/** A device whose own setting can change. */
function device(dark: boolean) {
  const query = Object.assign(new EventTarget(), { matches: dark });
  vi.stubGlobal('matchMedia', () => query);
  return { turn: (to: boolean) => act(() => { query.matches = to; query.dispatchEvent(new Event('change')); }) };
}
const shown = () => document.documentElement.dataset.theme;
const Dark = () => <p>{useDark() ? 'dark map' : 'light map'}</p>;

test('follows the device until someone chooses, and again when they go back', async () => {
  const { turn } = device(false);
  const user = userEvent.setup();
  followDevice();
  render(<><Appearance /><Dark /></>);
  expect((screen.getByLabelText('Same as device') as HTMLInputElement).checked).toBe(true);
  expect(shown()).toBe('light');
  turn(true);
  expect(shown()).toBe('dark');
  expect(screen.getByText('dark map')).toBeTruthy();

  await user.click(screen.getByLabelText('Light'));
  expect(shown()).toBe('light');
  expect(screen.getByText('light map')).toBeTruthy();
  turn(false);
  turn(true);
  expect(shown()).toBe('light');

  await user.click(screen.getByLabelText('Same as device'));
  expect(shown()).toBe('dark');
});

test('the choice is there on the next visit, before the app has loaded', async () => {
  device(true);
  const user = userEvent.setup();
  const { unmount } = render(<Appearance />);
  await user.click(screen.getByLabelText('Light'));
  unmount();
  delete document.documentElement.dataset.theme;
  new Function(readFileSync(join(import.meta.dirname, '../../public/theme.js'), 'utf8'))();
  expect(shown()).toBe('light');
  render(<Appearance />);
  expect((screen.getByLabelText('Light') as HTMLInputElement).checked).toBe(true);
});
