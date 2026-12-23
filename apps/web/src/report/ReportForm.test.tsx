import type { StationView } from '@openfumes/scorer/views';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReportDraft } from '../outbox/outbox.js';
import type { Receipt } from '../scan/receipt.js';
import type { Scanned } from '../scan/understand.js';
import { ReportForm } from './ReportForm.js';

const station: StationView = {
  id: 'osm:node/1', name: 'Marathon', brand: 'Marathon', lat: 38.5, lon: -89.8, prices: [],
  estimate: { regular: 3000, midgrade: 3400, premium: 3800, diesel: 4000 }, potSats: 0, pumps: [], verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
};

function setup(canShare = false, at: StationView = station) {
  const onSubmit = vi.fn(async (_draft: ReportDraft): Promise<{ sent: number; left: number; shared?: boolean | null }> => ({ sent: 1, left: 0 }));
  render(<ReportForm station={at} selectedFuel="regular" canShare={canShare} onSubmit={onSubmit} onClose={() => {}} now={() => 1796850000} />);
  return { onSubmit, user: userEvent.setup() };
}
const send = () => screen.getByRole('button', { name: 'Report prices' });

test('a mistyped price is caught before anything is saved', async () => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Regular'), '789');
  await user.click(send());
  expect(screen.getByText('That looks too high. Check the price.')).toBeTruthy();
  expect(screen.getByLabelText('Regular').getAttribute('aria-invalid')).toBe('true');
  expect(onSubmit).not.toHaveBeenCalled();
});

test('submits only the prices that were filled in', async () => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Regular'), '2.899');
  await user.click(send());
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(onSubmit.mock.calls[0]![0]).toMatchObject({
    stationId: 'osm:node/1', observedAt: 1796850000, prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }],
  });
  expect(await screen.findByText('Sent. Thanks for reporting.')).toBeTruthy();
});

test('the decimal point is filled in and the last 9 cannot be changed', async () => {
  const { onSubmit, user } = setup();
  const input = screen.getByLabelText<HTMLInputElement>('Regular');
  await user.type(input, '3210');
  expect(input.value).toBe('3.21');
  await user.type(input, '{Backspace}{Backspace}05');
  expect(input.value).toBe('3.05');
  await user.click(send());
  expect(onSubmit.mock.calls[0]![0].prices).toEqual([{ fuel: 'regular', mills: 3059, payment: 'credit' }]);
});

test('a fuel that the station is not known to sell can be added, and says so', async () => {
  const onSells = vi.fn(async () => {});
  const onSubmit = vi.fn(async (_draft: ReportDraft) => ({ sent: 1, left: 0 }));
  const user = userEvent.setup();
  render(<ReportForm station={station} selectedFuel="regular" canShare={false} onSells={onSells} onSubmit={onSubmit} onClose={() => {}} now={() => 1796850000} />);
  expect(screen.queryByLabelText('E85')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'It sells E85' }));
  expect(onSells).toHaveBeenCalledWith('e85');
  await user.type(screen.getByLabelText('E85'), '229');
  expect(screen.queryByRole('button', { name: 'It sells E85' })).toBeNull();
  expect(screen.getByRole('button', { name: 'It sells propane' })).toBeTruthy();
  await user.click(send());
  expect(onSubmit.mock.calls[0]![0].prices).toEqual([{ fuel: 'e85', mills: 2299, payment: 'credit' }]);
});

test('only fuels that are sold are asked for', () => {
  setup(false, { ...station, facilities: { premium: false, propane: true }, facilitySuggestions: [{ facility: 'taxfree_diesel', has: true, by: 'x' }] });
  expect(screen.queryByLabelText('Premium')).toBeNull();
  expect(screen.getByLabelText('Propane')).toBeTruthy();
  expect(screen.getByLabelText('Off-road diesel')).toBeTruthy();
  expect(screen.getByText(/dyed red and sold without road tax/)).toBeTruthy();
  expect(screen.getByText(/not the price to swap|A tank exchange has no price here/)).toBeTruthy();
});

test('a price can be marked as cash', async () => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Diesel'), '3.999');
  await user.click(screen.getByRole('checkbox', { name: 'Diesel is a cash price' }));
  await user.click(send());
  expect(onSubmit.mock.calls[0]![0].prices).toEqual([{ fuel: 'diesel', mills: 3999, payment: 'cash' }]);
});

test.each([
  [38.5, 0],
  [38.6, 1],
])('asks if it is the right station only when far from it (latitude %d)', async (latitude, warnings) => {
  vi.stubGlobal('navigator', { onLine: true, geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude, longitude: -89.8 } } as GeolocationPosition) } });
  setup();
  await act(async () => {});
  expect(screen.queryAllByText('Is this the right station? You are 6.9 mi away.')).toHaveLength(warnings);
});

describe('posting to the Nostr feed', () => {
  const box = () => screen.queryByRole('checkbox', { name: 'Also post this to my Nostr feed' }) as HTMLInputElement | null;
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('Regular'), '321');
    await user.click(send());
  };

  test('is not offered without a Nostr account', async () => {
    const { onSubmit, user } = setup(false);
    expect(box()).toBeNull();
    await fill(user);
    expect(onSubmit.mock.calls[0]![0].share).toBe(false);
  });

  test('is off until asked for, and then remembered', async () => {
    const { onSubmit, user } = setup(true);
    expect(box()!.checked).toBe(false);
    await fill(user);
    expect(onSubmit.mock.calls[0]![0].share).toBe(false);
    cleanup();

    const second = setup(true);
    second.onSubmit.mockResolvedValue({ sent: 1, left: 0, shared: true });
    await second.user.click(box()!);
    await fill(second.user);
    expect(second.onSubmit.mock.calls[0]![0].share).toBe(true);
    expect(await screen.findByText(/posted to your Nostr feed/)).toBeTruthy();
    cleanup();
    setup(true);
    expect(box()!.checked).toBe(true);
  });

  test('says when the report went out but the post did not', async () => {
    const { onSubmit, user } = setup(true);
    onSubmit.mockResolvedValue({ sent: 1, left: 0, shared: false });
    await fill(user);
    expect(await screen.findByText(/could not be posted/)).toBeTruthy();
  });
});

test('an empty form asks for a price', async () => {
  const { onSubmit, user } = setup();
  await user.click(send());
  expect(screen.getByText('Enter at least one price.')).toBeTruthy();
  expect(onSubmit).not.toHaveBeenCalled();
});

test('offline, it says the report is saved', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const { onSubmit, user } = setup();
  onSubmit.mockResolvedValue({ sent: 0, left: 1 });
  await user.type(screen.getByLabelText('Regular'), '2.899');
  await user.click(send());
  expect(await screen.findByText('Saved. It will send when you are back online.')).toBeTruthy();
});

test('online but with no relay answering, it does not claim to have sent', async () => {
  const { onSubmit, user } = setup();
  onSubmit.mockResolvedValue({ sent: 0, left: 1 });
  await user.type(screen.getByLabelText('Regular'), '2.899');
  await user.click(send());
  expect(await screen.findByText('Saved. It will send when the server answers.')).toBeTruthy();
});

describe('photos', () => {
  const NOW = 1796850000;
  const local = (at: number) => at - new Date(at * 1000).getTimezoneOffset() * 60;
  const pump = (mills: number, takenAt = NOW - 300): Scanned => ({ kind: 'pump', takenAt, prices: [{ fuel: 'regular', mills, sure: true }, { fuel: 'premium', mills: 5099, sure: false }] });
  const receipt = (part: Partial<Receipt> = {}): Scanned => ({
    kind: 'receipt', takenAt: NOW, receipt: { fuel: 'regular', mills: 3099, adds: true, payment: 'credit', discount: false, printed: local(NOW - 600), name: 'Prairie Fuels', street: null, ...part },
  });
  const file = () => new File(['x'], 'photo.jpg', { type: 'image/jpeg' });

  function scanning(...answers: Scanned[]) {
    const onSubmit = vi.fn(async (_draft: ReportDraft) => ({ sent: 1, left: 0 }));
    const scan = vi.fn(async () => answers.shift()!);
    render(
      <ReportForm station={{ ...station, pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: NOW, people: 1 }] }} selectedFuel="regular" canShare={false}
        onSubmit={onSubmit} onClose={() => {}} now={() => NOW} scan={scan} after={(name) => <p>Name: {name}</p>} />,
    );
    const user = userEvent.setup();
    const add = () => user.upload(screen.getByLabelText('Choose a photo'), file());
    return { onSubmit, user, add };
  }
  const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

  test('a pump fills in the form, for the driver to check and send', async () => {
    const { onSubmit, user, add } = scanning(pump(3199));
    await add();
    expect([value('Regular'), value('Premium')]).toEqual(['3.19', '5.09']);
    expect(screen.getByText(/Read 2 prices from the pump/)).toBeTruthy();
    expect(screen.getAllByText('This was hard to read. Check it.')).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      observedAt: NOW - 300,
      prices: [{ fuel: 'regular', mills: 3199, evidence: 'photo' }, { fuel: 'premium', mills: 5099, evidence: 'photo' }],
    });
  });

  test('a price that someone corrects is no longer from the photo', async () => {
    const { onSubmit, user, add } = scanning(pump(3199));
    await add();
    await user.clear(screen.getByLabelText('Regular'));
    await user.type(screen.getByLabelText('Regular'), '329');
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0].prices[0]).toEqual({ fuel: 'regular', mills: 3299, payment: 'credit' });
  });

  test.each([['the pump first', true], ['the receipt first', false]])('when the two differ it asks why, and sends both: %s', async (_name, pumpFirst) => {
    const { onSubmit, user, add } = scanning(...(pumpFirst ? [pump(3899), receipt()] : [receipt(), pump(3899)]));
    await add();
    await add();
    expect(value('Regular')).toBe('3.09');
    await user.click(send());
    expect(screen.getByText('Answer the question about your receipt first.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'No' }));
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      observedAt: NOW - 600,
      prices: [{ fuel: 'regular', mills: 3099, evidence: 'receipt', pumpMills: 3899 }, { fuel: 'premium', mills: 5099, evidence: 'photo' }],
    });
    expect(await screen.findByText('Name: Prairie Fuels')).toBeTruthy();
  });

  test('with a discount the price on the pump counts', async () => {
    const { onSubmit, user, add } = scanning(pump(3199), receipt());
    await add();
    await add();
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(value('Regular')).toBe('3.19');
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0].prices[0]).toEqual({ fuel: 'regular', mills: 3199, payment: 'credit', evidence: 'photo' });
  });

  test('a pump that agrees with the receipt is sent too, which ends a warning', async () => {
    const { onSubmit, user, add } = scanning(pump(3099), receipt());
    await add();
    await add();
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0].prices[0]).toMatchObject({ evidence: 'receipt', mills: 3099, pumpMills: 3099 });
  });

  test('a receipt with a discount on it is not used', async () => {
    const { add } = scanning(receipt({ discount: true }));
    await add();
    expect(value('Regular')).toBe('');
    expect(screen.getByText(/has a discount on it/)).toBeTruthy();
  });

  test('an old photo is not used', async () => {
    const { add } = scanning(pump(3199, NOW - 2 * 86_400));
    await add();
    expect(value('Regular')).toBe('');
    expect(screen.getByText(/more than a day old/)).toBeTruthy();
  });

  test('the price of a pump that is known to be wrong gets a warning', async () => {
    const { user } = scanning();
    await user.type(screen.getByLabelText('Regular'), '389');
    expect(screen.getByText(/A pump here showed this but charged/)).toBeTruthy();
  });

  const sign = (mills: number, over: object = {}): Scanned => ({ kind: 'sign', takenAt: NOW - 60, at: null, words: [], prices: [{ fuel: 'regular', mills, payment: 'credit', sure: true, ...over }] });

  test('a sign fills in the form as weaker evidence, and never replaces what the pump says', async () => {
    const { onSubmit, user, add } = scanning(sign(3099), pump(3199), sign(3099));
    await add();
    expect(value('Regular')).toBe('3.09');
    await add();
    await add();
    expect(value('Regular')).toBe('3.19');
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0].prices[0]).toMatchObject({ mills: 3199, evidence: 'photo' });
  });

  test('a cash price on a sign is sent as one', async () => {
    const { onSubmit, user, add } = scanning(sign(2999, { payment: 'cash' }));
    await add();
    await user.click(send());
    expect(onSubmit.mock.calls[0]![0].prices).toEqual([{ fuel: 'regular', mills: 2999, payment: 'cash', evidence: 'sign' }]);
  });

  test('a price far from the usual one is marked, because a digit was probably misread', async () => {
    const { add } = scanning(sign(1999));
    await add();
    expect(screen.getByText('This was hard to read. Check it.')).toBeTruthy();
  });

  test('a photo read before the station was known fills in the form at once', () => {
    render(<ReportForm station={station} selectedFuel="regular" canShare={false} onSubmit={vi.fn()} onClose={() => {}} now={() => NOW} scanned={sign(3099)} found="photo" />);
    expect(value('Regular')).toBe('3.09');
    expect(screen.getByText(/Read 1 price from the sign/)).toBeTruthy();
    expect(screen.getByText(/The app chose this station/)).toBeTruthy();
  });
});

test('DEF has a field from the start where the station is known to sell it', () => {
  setup(false, { ...station, facilities: { def: true } });
  expect(screen.getByLabelText('DEF')).toBeTruthy();
  expect(screen.queryByLabelText('E85')).toBeNull();
});

test('a station chosen because the person is there can be swapped for another', async () => {
  const other = vi.fn();
  const user = userEvent.setup();
  render(<ReportForm station={station} selectedFuel="regular" canShare={false} onSubmit={vi.fn()} onClose={() => {}} now={() => 1796850000} found="here" onOtherStation={other} />);
  expect(screen.getByText(/You are at this station/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Choose another station' }));
  expect(other).toHaveBeenCalled();
});

test('a price from a photo for a fuel that is not known to be sold here is asked about first', async () => {
  const onSells = vi.fn(async () => {});
  const user = userEvent.setup();
  const scanned: Scanned = { kind: 'pump', takenAt: null, prices: [{ fuel: 'taxfree_diesel', mills: 3299, sure: true }, { fuel: 'regular', mills: 2899, sure: true }] };
  render(<ReportForm station={station} selectedFuel="regular" canShare={false} scanned={scanned} onSells={onSells} onSubmit={async () => ({ sent: 1, left: 0 })} onClose={() => {}} now={() => 1796850000} />);
  expect(await screen.findByText('This photo shows off-road diesel. Does this station sell it?')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Regular').value).toBe('2.89');
  expect(screen.queryByLabelText('Off-road diesel')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Yes' }));
  expect(onSells).toHaveBeenCalledWith('taxfree_diesel');
  expect(screen.getByLabelText<HTMLInputElement>('Off-road diesel').value).toBe('3.29');
});

test('a price far from what fuel costs here takes the likeliest digit read differently that is near it', async () => {
  // A dim 4 on an LED sign reads as a 9. Diesel costs about 4.00 here, so 4.799 is far likelier than 9.799.
  const scanned: Scanned = { kind: 'sign', takenAt: null, at: null, words: [], prices: [{ fuel: 'diesel', mills: 9799, payment: 'credit', sure: true }, { fuel: 'regular', mills: 3099, payment: 'credit', sure: true }] };
  render(<ReportForm station={station} selectedFuel="regular" canShare={false} scanned={scanned} onSubmit={async () => ({ sent: 1, left: 0 })} onClose={() => {}} now={() => 1796850000} />);
  expect((await screen.findByLabelText<HTMLInputElement>('Diesel')).value).toBe('4.79');
  expect(screen.getByLabelText<HTMLInputElement>('Regular').value).toBe('3.09');
});

test('when the login has ended it says so before anything is typed, and the report waits for it', async () => {
  const onSubmit = vi.fn(async (_draft: ReportDraft) => ({ sent: 0, left: 1 }));
  const user = userEvent.setup();
  render(<ReportForm station={station} selectedFuel="regular" canShare={false} loginEnded onSubmit={onSubmit} onClose={() => {}} now={() => 1796850000} />);
  expect(screen.getByRole('alert').textContent).toContain('Your login has ended');
  await user.type(screen.getByLabelText('Regular'), '2.899');
  await user.click(send());
  expect(await screen.findByText('Saved. It will send once you log in again.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Log in again' })).toBeTruthy();
});

const canadian: StationView = { ...station, name: 'Example Gas', brand: null, country: 'CA', currency: 'CAD', unit: 'l', estimate: {} };

test('at a Canadian station every digit is typed, and the report says where it is', async () => {
  const { onSubmit, user } = setup(false, canadian);
  const input = screen.getByLabelText<HTMLInputElement>('Regular, cents a litre');
  await user.type(input, '159');
  await user.click(send());
  expect(screen.getByText('Enter every digit on the sign, like 159.9.')).toBeTruthy();
  await user.type(input, '9');
  expect(input.value).toBe('159.9');
  await user.click(send());
  expect(onSubmit.mock.calls[0]![0]).toMatchObject({ country: 'CA', prices: [{ fuel: 'regular', mills: 1599, payment: 'credit' }] });
});

test('a US report says nothing about a country, as before', async () => {
  const { onSubmit, user } = setup();
  await user.type(screen.getByLabelText('Regular'), '289');
  await user.click(send());
  expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('country');
});

test('a Canadian price that is still right is filled in with one tap', async () => {
  const { user } = setup(false, { ...canadian, prices: [{ fuel: 'regular', payment: 'credit', mills: 899, observedAt: 1796850000 - 7200, status: 'reported', freshness: 'fresh', evidence: null }] });
  await user.click(screen.getByRole('button', { name: /Still/ }));
  expect(screen.getByLabelText<HTMLInputElement>('Regular, cents a litre').value).toBe('89.9');
});

test('photos are not offered at a Canadian station, and one read before the station was known fills in nothing', () => {
  setup();
  expect(document.querySelector('input[type=file]')).toBeTruthy();
  cleanup();
  const scanned: Scanned = { kind: 'sign', prices: [{ fuel: 'regular', mills: 2899, payment: 'credit', sure: true }], at: null, words: [], takenAt: null };
  render(<ReportForm station={canadian} selectedFuel="regular" canShare={false} scanned={scanned} onSubmit={vi.fn()} onClose={() => {}} now={() => 1796850000} />);
  expect(document.querySelector('input[type=file]')).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('Regular, cents a litre').value).toBe('');
  expect(screen.getByText(/reads photos only for stations in the United States/)).toBeTruthy();
});

test('what is said about a fuel fits the country', () => {
  setup(false, { ...canadian, facilities: { propane: true, taxfree_diesel: true } });
  expect(screen.getByText(/price per litre when they fill your tank/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'The IRS rules' })).toBeNull();
});

test('an official price that is still right is filled in with one tap, and says that it is official', async () => {
  const { user } = setup(false, { ...canadian, official: { source: "Régie de l'énergie", date: '2026-12-09', observedAt: 1796850000 - 7200, freshness: 'fresh', prices: [{ fuel: 'regular', mills: 1419 }] } });
  await user.click(screen.getByRole('button', { name: /Still .* \(official, 7:00/ }));
  expect(screen.getByLabelText<HTMLInputElement>('Regular, cents a litre').value).toBe('141.9');
});

describe('at 100 places in a day', () => {
  const NOTE = /You've reported prices at 100 different places in the last 24 hours\. Thank you! Prices from more places still show on the map, but points and rewards for them pause until the first of those 100 is a day old\./;
  async function report(isAtLimit: () => Promise<boolean>, left = 0) {
    const user = userEvent.setup();
    render(<ReportForm station={station} selectedFuel="regular" canShare={false} isAtLimit={isAtLimit} onSubmit={async () => ({ sent: 1 - left, left })} onClose={() => {}} now={() => 1796850000} />);
    await user.type(screen.getByLabelText('Regular'), '289');
    await user.click(send());
    await screen.findByText(left === 0 ? 'Sent. Thanks for reporting.' : /^Saved\./);
  }

  test('says thanks and what pauses, after the report is sent', async () => {
    await report(async () => true);
    expect((await screen.findByText(NOTE)).textContent).toMatch(NOTE);
  });

  test('says nothing below that, when the server does not answer, or before the report is sent', async () => {
    const isAtLimit = vi.fn(async () => true);
    for (const [ask, left] of [[async () => false, 0], [async () => { throw new Error('offline'); }, 0], [isAtLimit, 1]] as const) {
      await report(ask, left);
      await act(async () => {});
      expect(screen.queryByText(NOTE)).toBeNull();
      cleanup();
    }
    expect(isAtLimit).not.toHaveBeenCalled();
  });
});
