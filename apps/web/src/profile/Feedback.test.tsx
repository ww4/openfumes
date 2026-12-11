import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Feedback } from './Feedback.js';

const config = vi.hoisted(() => ({ apiUrl: '', feedback: true, sourceUrl: 'https://github.com/ww4/openfumes' as string | null }));
vi.mock('../config.js', () => ({ config }));
beforeEach(() => Object.assign(config, { feedback: true, sourceUrl: 'https://github.com/ww4/openfumes' }));

function server(status: number) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetch);
  return { sent: () => fetch.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(init.body as string) })) };
}
const button = () => screen.getByRole('button', { name: 'Send feedback' }) as HTMLButtonElement;

test('sends what was written, and says which browser only if allowed', async () => {
  const { sent } = server(204);
  const user = userEvent.setup();
  render(<Feedback />);
  expect(button().disabled).toBe(true);
  await user.type(screen.getByLabelText(/What works/), 'More diesel');
  await user.type(screen.getByLabelText(/How to reach you/), 'me@example.com');
  await user.click(screen.getByLabelText('Say which browser I use'));
  await user.click(button());
  expect(await screen.findByText('Sent. Thank you!')).toBeTruthy();
  expect(sent()).toEqual([{ url: '/feedback', message: 'More diesel', contact: 'me@example.com', device: '' }]);
  await user.click(screen.getByRole('button', { name: 'Write another' }));
  expect((screen.getByLabelText(/What works/) as HTMLTextAreaElement).value).toBe('');
});

test('keeps the text when it cannot be sent, also after looking elsewhere in the app', async () => {
  server(502);
  const user = userEvent.setup();
  const { unmount } = render(<Feedback />);
  await user.type(screen.getByLabelText(/What works/), 'Slow map');
  await user.click(button());
  expect((await screen.findByRole('alert')).textContent).toContain('was not sent');
  unmount();
  render(<Feedback />);
  expect((screen.getByLabelText(/What works/) as HTMLTextAreaElement).value).toBe('Slow map');
});

test('where the server takes no feedback, only the link to GitHub shows', () => {
  config.feedback = false;
  const { container } = render(<Feedback />);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://github.com/ww4/openfumes/issues');
  config.sourceUrl = 'https://git.example.org/fumes';
  container.remove();
  expect(render(<Feedback />).container.textContent).toBe('');
});
