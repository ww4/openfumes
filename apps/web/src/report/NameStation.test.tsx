import type { NameEvidence } from '@openfumes/protocol';
import type { StationView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NameStation } from './NameStation.js';

const ME = 'a'.repeat(64);
const EARLIER = 'c'.repeat(64);
const OTHER = 'b'.repeat(64);
const SIGN = { from: 'sign' };
const PAGE = 'https://www.example.com/shell';
const base: StationView = {
  id: 'osm:node/1', name: 'Gas station', brand: null, lat: 38.5, lon: -89.8, prices: [], estimate: {},
  potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: null, nameSuggestions: [], nameLinks: [],
};

function setup(over: Partial<StationView> = {}, left = 0) {
  const onName = vi.fn(async (_name: string, _evidence: NameEvidence) => ({ left }));
  const { container } = render(<NameStation station={{ ...base, ...over }} mine={new Set([ME, EARLIER])} onName={onName} />);
  return { container, onName, user: userEvent.setup() };
}

test('a name is tidied before it is sent', async () => {
  const { onName, user } = setup();
  await user.click(screen.getByRole('button', { name: 'Add its name' }));
  await user.type(screen.getByLabelText('Name of the station'), '  Corner   Fuel ');
  await user.click(screen.getByRole('button', { name: 'Send name' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('Corner Fuel', SIGN);
  expect(await screen.findByText(/You named this station Corner Fuel\. Everyone can see it now/)).toBeTruthy();
});

test('something that is not a name is not sent', async () => {
  const { onName, user } = setup();
  await user.click(screen.getByRole('button', { name: 'Add its name' }));
  await user.type(screen.getByLabelText('Name of the station'), 'gas station');
  await user.click(screen.getByRole('button', { name: 'Send name' }));
  expect(screen.getByRole('alert').textContent).toContain('name of the station');
  expect(onName).not.toHaveBeenCalled();
});

test("another driver's name can be confirmed with one tap", async () => {
  const { onName, user } = setup({ nameSuggestions: [{ name: 'Shell', by: OTHER, link: null }] });
  await user.click(screen.getByRole('button', { name: 'I see that sign' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('Shell', SIGN);
});

test.each([['in use', ME], ['used before', EARLIER]])('nobody is asked to confirm a name of their own, from the key %s', (_name, by) => {
  setup({ name: 'Shell', nameSource: 'driver', nameSuggestions: [{ name: 'Shell', by, link: null }] });
  expect(screen.getByText(/You named this station Shell/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'I see that sign' })).toBeNull();
});

test('without a connection it says the name will be sent later', async () => {
  const { user } = setup({ nameSuggestions: [{ name: 'Shell', by: OTHER, link: null }] }, 1);
  await user.click(screen.getByRole('button', { name: 'I see that sign' }));
  expect(await screen.findByText(/Saved: Shell\. It will send when you are back online/)).toBeTruthy();
});

test('a name from drivers can be corrected, and one from OpenStreetMap is left alone', async () => {
  const { onName, user } = setup({ name: 'Shell', nameSource: 'drivers' });
  await user.click(screen.getByRole('button', { name: 'Wrong name?' }));
  await user.type(screen.getByLabelText('Name of the station'), 'BP');
  await user.click(screen.getByRole('button', { name: 'Send name' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('BP', SIGN);
  expect(setup({ name: 'Shell', nameSource: 'osm' }).container.textContent).toBe('');
});

test('a link can be given instead of seeing the sign, even pasted with other text', async () => {
  const { onName, user } = setup();
  await user.click(screen.getByRole('button', { name: 'Add its name' }));
  await user.type(screen.getByLabelText('Name of the station'), 'Shell');
  await user.type(screen.getByLabelText(/Link to its page/), 'http://example.com');
  await user.click(screen.getByRole('button', { name: 'Send name' }));
  expect(screen.getByRole('alert').textContent).toContain('https://');
  expect(onName).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText(/Link to its page/));
  await user.type(screen.getByLabelText(/Link to its page/), `Shell, Main Street ${PAGE}`);
  await user.click(screen.getByRole('button', { name: 'Send name' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('Shell', { from: 'link', url: PAGE });
});

test('a link can be checked, which is told apart from seeing the sign', async () => {
  const { onName, user } = setup({ nameSuggestions: [{ name: 'Shell', by: OTHER, link: PAGE }] });
  const link = screen.getByRole('link', { name: 'Check it on example.com' });
  expect(link.getAttribute('href')).toBe(PAGE);
  expect(link.getAttribute('rel')).toContain('noopener');
  await user.click(screen.getByRole('button', { name: 'The page shows that name' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('Shell', { from: 'link', url: PAGE });
});

test('a name that counts keeps its evidence', () => {
  setup({ name: 'Shell', nameSource: 'drivers', nameLinks: [PAGE] });
  expect(screen.getByRole('link', { name: 'Check it on example.com' })).toBeTruthy();
});

test('the name on a receipt is used with one tap, and not offered when it is known already', async () => {
  const onName = vi.fn(async (_name: string, _evidence: NameEvidence) => ({ left: 0 }));
  const show = (name: string, nameSource: StationView['nameSource']) => (
    <NameStation station={{ ...base, name, nameSource }} mine={new Set([ME])} receiptName="Prairie Fuels" onName={onName} />
  );
  const { rerender } = render(show('Gas station', null));
  await userEvent.setup().click(screen.getByRole('button', { name: 'Use this name' }));
  expect(onName).toHaveBeenCalledExactlyOnceWith('Prairie Fuels', { from: 'receipt' });
  expect(screen.queryByRole('button', { name: 'Use this name' })).toBeNull();
  rerender(show('PRAIRIE FUELS', 'drivers'));
  expect(screen.queryByRole('button', { name: 'Use this name' })).toBeNull();
});
