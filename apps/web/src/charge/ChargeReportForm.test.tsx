import type { ChargerView } from '@openfumes/scorer/views';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChargeReportForm } from './ChargeReportForm.js';

const charger: ChargerView = {
  id: 'afdc:1', name: 'Example Charger', network: null, address: '', lat: 38.5, lon: -89.8, hours: null, customersOnly: false, teslaOnly: false, price: null,
  ports: [{ plug: 'ccs', kw: 150, fast: true, count: 1 }], reported: [],
};

test.each([[true, 0], [false, 0], [true, 1]])('says what pauses at 100 places (at the limit: %s, still waiting to send: %i)', async (atLimit, left) => {
  const isAtLimit = vi.fn(async () => atLimit);
  const user = userEvent.setup();
  render(<ChargeReportForm charger={charger} onSubmit={async () => ({ left })} onClose={() => {}} isAtLimit={isAtLimit} />);
  await user.type(screen.getByLabelText('Price per kWh'), '0.48');
  await user.click(screen.getByRole('button', { name: 'Report price' }));
  await screen.findByText(left === 0 ? 'Sent. Thanks for reporting.' : /^Saved\./);
  await act(async () => {});
  expect(screen.queryByText(/You've reported prices at 100 different places in the last 24 hours\. Thank you!/) !== null).toBe(atLimit && left === 0);
  expect(isAtLimit).toHaveBeenCalledTimes(left === 0 ? 1 : 0);
});
