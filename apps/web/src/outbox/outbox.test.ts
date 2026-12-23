import type { Event } from 'nostr-tools/pure';
import { loadIdentity } from '../identity/identity.js';
import { enqueue, flush, pending, type ReportDraft } from './outbox.js';

const NOW = 1796850000;
const draft = (over: Partial<ReportDraft> = {}): ReportDraft => ({
  localId: 'one', stationId: 'osm:node/1', lat: 38.5, lon: -89.8, observedAt: NOW - 3600,
  prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }], ...over,
});
const now = () => NOW;
const tag = (e: Event, name: string) => e.tags.find((t) => t[0] === name)?.[1];

test('a draft survives a reload', async () => {
  await enqueue(draft());
  vi.resetModules();
  const reloaded = await import('./outbox.js');
  expect(await reloaded.pending()).toEqual([draft()]);
});

test('a draft stays until a relay takes it, then goes out signed with the current time', async () => {
  const identity = await loadIdentity();
  await enqueue(draft());
  expect(await flush(identity, async () => false, now)).toEqual({ sent: 0, left: 1 });

  const sent: Event[] = [];
  expect(await flush(identity, async (e) => sent.push(e) > 0, now)).toEqual({ sent: 1, left: 0 });
  expect(sent).toHaveLength(1);
  expect(tag(sent[0]!, 'observed_at')).toBe(String(NOW - 3600));
  expect(sent[0]!.created_at).toBe(NOW);
  expect(await pending()).toEqual([]);
});

test('a station name waits and goes out the same way', async () => {
  const identity = await loadIdentity();
  await enqueue({ localId: 'n', stationId: 'osm:node/1', lat: 38.5, lon: -89.8, observedAt: NOW - 3600, name: 'Corner Fuel', evidence: { from: 'sign' } });
  expect(await flush(identity, async () => false, now)).toEqual({ sent: 0, left: 1 });
  const sent: Event[] = [];
  expect(await flush(identity, async (e) => sent.push(e) > 0, now)).toEqual({ sent: 1, left: 0 });
  expect(sent[0]).toMatchObject({ kind: 3664, created_at: NOW });
  expect(tag(sent[0]!, 'name')).toBe('Corner Fuel');
});

test('a charging price waits and goes out the same way', async () => {
  const identity = await loadIdentity();
  await enqueue({
    localId: 'c', chargerId: 'afdc:1', chargerName: 'City Garage', lat: 38.5, lon: -89.8, observedAt: NOW - 3600, speed: 'fast', cost: { unit: 'kwh', mills: 480, session: 0 },
  });
  const sent: Event[] = [];
  expect(await flush(identity, async (e) => sent.push(e) > 0, now)).toEqual({ sent: 1, left: 0 });
  expect(sent[0]).toMatchObject({ kind: 3666, created_at: NOW });
  expect(tag(sent[0]!, 'observed_at')).toBe(String(NOW - 3600));
});

test('a draft over 24 hours old is dropped, not sent', async () => {
  await enqueue(draft({ observedAt: NOW - 25 * 3600 }));
  const publish = vi.fn(async () => true);
  expect(await flush(await loadIdentity(), publish, now)).toEqual({ sent: 0, left: 0 });
  expect(publish).not.toHaveBeenCalled();
  expect(await pending()).toEqual([]);
});

test('says which drafts were sent, and a failure there does not bring one back', async () => {
  const identity = await loadIdentity();
  await enqueue(draft({ share: true }));
  const onSent = vi.fn(async () => { throw new Error('no relay'); });
  expect(await flush(identity, async () => false, now, onSent)).toEqual({ sent: 0, left: 1 });
  expect(onSent).not.toHaveBeenCalled();
  expect(await flush(identity, async () => true, now, onSent)).toEqual({ sent: 1, left: 0 });
  expect(onSent).toHaveBeenCalledExactlyOnceWith(draft({ share: true }));
});

test('two flushes at once send each draft once', async () => {
  const identity = await loadIdentity();
  await enqueue(draft());
  const publish = vi.fn(async () => true);
  await Promise.all([flush(identity, publish, now), flush(identity, publish, now)]);
  expect(publish).toHaveBeenCalledOnce();
});

test('one draft that fails does not hold up the next, and a draft added meanwhile is kept', async () => {
  const identity = await loadIdentity();
  await enqueue(draft());
  await enqueue(draft({ localId: 'two', stationId: 'osm:node/2' }));
  const result = await flush(identity, async (e) => {
    if (tag(e, 'i') === 'osm:node:2') return true;
    await enqueue(draft({ localId: 'three' }));
    throw new Error('refused');
  }, now);
  expect(result.sent).toBe(1);
  expect((await pending()).map((d) => d.localId)).toEqual(['one', 'three']);
});

test('a draft goes out in the currency and unit of its station, and one from before countries in dollars per gallon', async () => {
  const identity = await loadIdentity();
  const units = async (over: Partial<ReportDraft>) => {
    await enqueue(draft(over));
    const sent: Event[] = [];
    await flush(identity, async (e) => sent.push(e) > 0, now);
    return [tag(sent[0]!, 'currency'), tag(sent[0]!, 'unit')];
  };
  expect(await units({})).toEqual(['USD', 'gal']);
  expect(await units({ country: 'CA', prices: [{ fuel: 'regular', mills: 1599, payment: 'credit' }] })).toEqual(['CAD', 'l']);
});
