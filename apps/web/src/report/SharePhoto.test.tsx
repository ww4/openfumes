import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScanReport } from '../api/client.js';
import { config } from '../config.js';
import type { Scanned } from '../scan/understand.js';
import { ScanPhoto, trouble } from './ScanPhoto.js';
import { SharePhoto } from './SharePhoto.js';

const pump = (sure: boolean, missing?: number): Scanned => ({ kind: 'pump', takenAt: null, prices: [{ fuel: 'regular', mills: 3099, sure }], ...(missing && { missing }) });

test('a photo is offered only when it was read badly, and never a receipt', () => {
  expect(trouble(null, [])).toBe('unreadable');
  expect(trouble({ kind: 'nothing' }, [])).toBe('nothing');
  expect(trouble(pump(true), [])).toBeNull();
  expect(trouble(pump(false), [])).toBe('unsure');
  expect(trouble(pump(true, 1), [])).toBe('missed');
  expect(trouble(pump(true), [{ fuel: 'regular', mills: 3199 }])).toBe('changed');
  const receipt: Scanned = { kind: 'receipt', takenAt: null, receipt: { fuel: 'regular', mills: 3099, adds: true, payment: 'credit', discount: false, printed: null, name: null, street: null } };
  expect(trouble(receipt, [{ fuel: 'regular', mills: 3199 }])).toBeNull();
});

test('nothing is sent until the person says so, and then only the redrawn picture with what was read and typed', async () => {
  const user = userEvent.setup();
  const about: ScanReport = { kind: 'pump', why: 'changed', read: [{ fuel: 'diesel', mills: 9799 }], typed: [{ fuel: 'diesel', mills: 4799 }] };
  const clean = vi.fn(async () => new Blob(['clean'], { type: 'image/jpeg' }));
  const send = vi.fn(async () => {});
  const onDone = vi.fn();
  render(<SharePhoto photo={new Blob(['raw'])} about={about} onDone={onDone} clean={clean} send={send} />);
  expect(screen.getByText(/The app read this photo wrong/)).toBeTruthy();
  expect(screen.getByText(/deleted after 90 days/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Send photo' }));
  expect(send).toHaveBeenCalledWith(await clean.mock.results[0]!.value, about);
  expect(onDone).toHaveBeenCalled();
});

test('no thanks sends nothing', async () => {
  const user = userEvent.setup();
  const send = vi.fn(async () => {});
  const onDone = vi.fn();
  render(<SharePhoto photo={new Blob(['raw'])} about={{ kind: 'nothing', why: 'nothing', read: [], typed: [] }} onDone={onDone} send={send} clean={async (b) => b} />);
  await user.click(screen.getByRole('button', { name: 'No thanks' }));
  expect(onDone).toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

describe('after a photo is read', () => {
  const was = config.scanPhotos;
  afterEach(() => { config.scanPhotos = was; });
  const Offer = ({ about }: { about: ScanReport }) => <p>Offer: {about.why} {about.typed.map((t) => t.mills).join()}</p>;
  const file = () => new File(['x'], 'photo.jpg', { type: 'image/jpeg' });

  async function scanned(answer: Scanned, corrected: { fuel: 'regular'; mills: number }[] = []) {
    const user = userEvent.setup();
    const view = render(<ScanPhoto hint="Hint" driving={false} onScanned={() => 'Read.'} scan={async () => answer} share={Offer as never} corrected={corrected} />);
    await user.upload(screen.getByLabelText('Choose a photo'), file());
    await screen.findByText('Read.');
    return view;
  }

  test('offers the photo when the server takes photos and it was read badly', async () => {
    config.scanPhotos = true;
    await scanned({ kind: 'nothing' });
    expect(screen.getByText('Offer: nothing')).toBeTruthy();
  });

  test('offers it when the driver typed over a price it read', async () => {
    config.scanPhotos = true;
    await scanned(pump(true), [{ fuel: 'regular', mills: 3199 }]);
    expect(screen.getByText('Offer: changed 3199')).toBeTruthy();
  });

  test('a photo that could not be read is offered with what went wrong, for the review', async () => {
    config.scanPhotos = true;
    const user = userEvent.setup();
    const Error_ = ({ about }: { about: ScanReport }) => <p>Offer: {about.why} {about.error}</p>;
    render(<ScanPhoto hint="Hint" driving={false} onScanned={() => 'Read.'} scan={async () => { throw new RangeError('Array buffer allocation failed'); }} share={Error_ as never} />);
    await user.upload(screen.getByLabelText('Choose a photo'), file());
    expect(await screen.findByText('Offer: unreadable RangeError: Array buffer allocation failed')).toBeTruthy();
  });

  test('says nothing when it was read well, or the server takes no photos', async () => {
    config.scanPhotos = true;
    const { unmount } = await scanned(pump(true));
    expect(screen.queryByText(/Offer/)).toBeNull();
    unmount();
    config.scanPhotos = false;
    await scanned({ kind: 'nothing' });
    expect(screen.queryByText(/Offer/)).toBeNull();
  });
});
