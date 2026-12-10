import type { Event } from 'nostr-tools/pure';
import { NotPublished, publishNow } from './publish.js';

const event = { id: 'a' } as Event;
const noWait = async () => {};
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
const failing = (reason: unknown) => vi.fn(async () => { throw new AggregateError([reason]); });

test('tries again with the same event while nothing answers', async () => {
  const send = failing('connection failure: connection timed out');
  send.mockRejectedValueOnce(new AggregateError(['connection failure: connection timed out'])).mockResolvedValueOnce(undefined as never);
  await publishNow(event, send, noWait);
  expect(send.mock.calls).toEqual([[event], [event]]);
});

test('gives up after three tries, without a reason', async () => {
  const send = failing(new Error('publish timed out'));
  await expect(publishNow(event, send, noWait)).rejects.toMatchObject({ refusal: null });
  expect(send).toHaveBeenCalledTimes(3);
});

test('a refusal is not tried again, and keeps its reason', async () => {
  const send = failing(new Error('invalid: the date is more than 10 minutes off. Check your clock'));
  const error: unknown = await publishNow(event, send, noWait).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(NotPublished);
  expect(error).toMatchObject({ refusal: 'the date is more than 10 minutes off. Check your clock' });
  expect(send).toHaveBeenCalledOnce();
});
