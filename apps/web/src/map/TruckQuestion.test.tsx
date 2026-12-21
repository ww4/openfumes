import type { StationView } from '@openfumes/scorer/views';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TruckBanner } from './TruckBanner.js';
import { TruckQuestion } from './TruckQuestion.js';

const station: StationView = {
  id: 'osm:way/1', name: 'Exit 12 Truck Plaza', brand: null, lat: 38.5, lon: -89.8, prices: [], estimate: {}, potSats: 0, pumps: [], verifiedSats: 0,
  pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [], truckQuestion: { sources: ['osm_score', 'atp'] },
};

test('asks whether a semi can fill up, says why it asks, and sends the answer', async () => {
  const onAnswer = vi.fn(async () => ({ left: 0 }));
  render(<TruckQuestion station={station} answered={false} onAnswer={onAnswer} onPledge={() => {}} />);
  expect(screen.getByRole('heading', { name: 'Can a semi fill up here?' })).toBeTruthy();
  expect(screen.getByText(/OpenStreetMap \(a truck lot, a scale, showers\) and the brand's own list/)).toBeTruthy();
  expect(screen.queryByText(/to the driver whose answer settles it/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false);
  expect((await screen.findByRole('status')).textContent).toBe('Thanks. It counts once a second driver agrees.');
  expect(screen.queryByRole('button', { name: 'Yes, semis can' })).toBeNull();
});

test('shows the sats put up for an answer, and offers to add some', async () => {
  const onPledge = vi.fn();
  render(<TruckQuestion station={{ ...station, truckQuestion: undefined, truckSats: 1500 }} answered={false} onAnswer={async () => ({ left: 1 })} onPledge={onPledge} />);
  expect(screen.getByText(/to the driver whose answer settles it: the second one to agree, yes or no/)).toBeTruthy();
  expect(screen.getByText('1,500 sats')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Yes, semis can' }));
  expect((await screen.findByRole('status')).textContent).toMatch(/send when you are back online/);
  await userEvent.click(screen.getByRole('button', { name: 'Put up sats for an answer' }));
  expect(onPledge).toHaveBeenCalled();
});

test('does not ask someone who already answered', () => {
  render(<TruckQuestion station={station} answered onAnswer={async () => ({ left: 0 })} onPledge={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Yes, semis can' })).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/You answered this/);
});

test('the truck mode banner lists possible truck stops around here on request', async () => {
  const onOpen = vi.fn();
  const findQuestions = vi.fn(async () => [{ ...station, truckSats: 200 }]);
  render(<TruckBanner onOff={() => {}} findQuestions={findQuestions} onOpen={onOpen} onMissing={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: 'About truck mode' }));
  await userEvent.click(screen.getByRole('button', { name: 'Possible truck stops around here' }));
  expect(await screen.findByText(/200 sats for an answer/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Exit 12 Truck Plaza' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'osm:way/1' }));
  expect(screen.queryByText(/may be truck stops/)).toBeNull(); // the banner folds, so the station has the screen
});

test('the banner says so when there are none, or the server does not answer', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const findQuestions = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down'));
  const { unmount } = render(<TruckBanner onOff={() => {}} findQuestions={findQuestions} />);
  await userEvent.click(screen.getByRole('button', { name: 'About truck mode' }));
  await userEvent.click(screen.getByRole('button', { name: 'Possible truck stops around here' }));
  expect((await screen.findByRole('status')).textContent).toBe('None around here that need an answer.');
  unmount();
  render(<TruckBanner onOff={() => {}} findQuestions={findQuestions} />);
  await userEvent.click(screen.getByRole('button', { name: 'About truck mode' }));
  await userEvent.click(screen.getByRole('button', { name: 'Possible truck stops around here' }));
  expect((await screen.findByRole('status')).textContent).toMatch(/did not answer/);
  expect(warn).toHaveBeenCalled();
});
