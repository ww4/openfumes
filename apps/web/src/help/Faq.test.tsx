import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANSWERS } from './answers.js';
import { Faq } from './Faq.js';

const goTo = (hash: string) => act(() => { location.hash = hash; dispatchEvent(new HashChangeEvent('hashchange')); });
const isOpen = (question: string) => (screen.getByText(question).closest('details') as HTMLDetailsElement).open;
afterEach(() => history.replaceState(null, '', '/'));

test('opens from a link, at the question that was asked, and closes', async () => {
  const user = userEvent.setup();
  render(<Faq />);
  expect(screen.queryByRole('dialog')).toBeNull();
  goTo('#faq/rewards');
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(isOpen("Why don't I see my reward?")).toBe(true);
  expect(isOpen('Am I private?')).toBe(false);
  goTo('#faq/private');
  expect(isOpen('Am I private?')).toBe(true);
  await user.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(location.hash).toBe('');
});

test('Escape closes it and gives the focus back', async () => {
  const user = userEvent.setup();
  render(<><button type="button">Before</button><Faq /></>);
  screen.getByText('Before').focus();
  goTo('#faq');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByText('Before'));
});

test('every link to a question in the app leads to one', () => {
  const ids = ANSWERS.flatMap((t) => t.answers.map((a) => a.id));
  expect(new Set(ids).size).toBe(ids.length);
  const src = join(import.meta.dirname, '..');
  const linked = (readdirSync(src, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
    .flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/#faq\/([a-z-]+)/g)].map((m) => m[1]!));
  expect(linked.length).toBeGreaterThan(5);
  expect(linked.filter((id) => !ids.includes(id))).toEqual([]);
});
