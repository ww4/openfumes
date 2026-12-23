import { buildClaimTemplate, buildReportTemplate, KIND_CLAIM, parseClaim } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { block } from './blocked.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import type { ProviderLookup } from './lightning.js';
import { context, keys, noRouter, NOW, pledgeEvent as anyPledge, reference, reportEvent, station, zapReceipt } from './testing.js';

const DAY = 86_400;
const ourKey = generateSecretKey();
const provider = generateSecretKey();
const pledgeEvent: typeof anyPledge = (key, opts) => anyPledge(key, { scorer: getPublicKey(ourKey), ...opts });
const [A, B, C] = [keys.a, keys.b, keys.c].map(getPublicKey) as [string, string, string];

function setup(db: Db = openDb(':memory:'), providerOf: ProviderLookup = async () => getPublicKey(provider), scorerKey = ourKey) {
  const ctx = { ...context([station('osm:node/1'), station('osm:node/2')]), scorerPubkey: getPublicKey(scorerKey) };
  let time = NOW;
  const published: Event[] = [];
  const scorer = new Scorer({ db, ctx, providerOf, now: () => time, publish: async (t) => void published.push(finalizeEvent(t, scorerKey)) });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => time });
  const get = async (url: string) => (await api.inject(url)).json();
  return {
    db, scorer, published, get, setTime: (t: number) => { time = t; },
    claims: () => published.filter((e) => e.kind === KIND_CLAIM),
    pot: async () => {
      const [view] = (await get('/v1/stations?bbox=-90,38,-89,39')).filter((s: { id: string }) => s.id === 'osm:node/1');
      return [view.potSats, view.pledgeCount];
    },
  };
}
const deletion = (key: Uint8Array, id: string) => finalizeEvent({ kind: 5, created_at: NOW, content: '', tags: [['e', id]] }, key);

test('a report wins every matching pledge, once', async () => {
  const s = setup();
  const pledges = [pledgeEvent(keys.a), pledgeEvent(keys.c, { sats: 1000, fuel: 'regular' }), pledgeEvent(keys.c, { sats: 99, fuel: 'diesel' })];
  for (const p of pledges) expect(await s.scorer.handleEvent(p)).toBe('processed');
  expect(await s.pot()).toEqual([1599, 3]);

  s.setTime(NOW + 60);
  const report = reportEvent(keys.b, { at: NOW + 60 });
  await s.scorer.handleEvent(report);
  expect(s.claims().map(parseClaim).map((c) => c.ok && [c.value.pledgeId, c.value.sats, c.value.reporter, c.value.reportId])).toEqual([
    [pledges[0]!.id, 500, B, report.id],
    [pledges[1]!.id, 1000, B, report.id],
  ]);
  expect(await s.pot()).toEqual([99, 1]);

  await s.scorer.handleEvent(reportEvent(keys.a, { at: NOW + 61 }));
  expect(s.claims()).toHaveLength(2);
});

test('the claim in the API is the event on the relay', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  const [claim] = await s.get(`/v1/claims?pledger=${A}`);
  expect(claim).toMatchObject({ id: s.claims()[0]!.id, pledger: A, reporter: B, sats: 500, status: 'unpaid', paidAt: null,
    stationName: 'Station osm:node/1', price: { fuel: 'regular', payment: 'credit', mills: 2899, currency: 'USD', unit: 'gal' }, confirmed: false, confirmedByEstablished: false, reporterPoints: 30, reporterEstablished: false,
  });
  expect(await s.get(`/v1/claims?reporter=${B}`)).toEqual([claim]);
  expect(buildClaimTemplate(claim, claim.createdAt, 'v2').tags).toEqual(s.claims()[0]!.tags);
});

test('a pledge outside the limits, or for an unknown station, is ignored', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 20 }))).toBe('invalid');
  expect(await s.scorer.handleEvent(pledgeEvent(keys.a, { days: 31 }))).toBe('invalid');
  expect(await s.scorer.handleEvent(pledgeEvent(keys.a, { stationId: 'osm:node/9' }))).toBe('invalid');
  expect(await s.pot()).toEqual([0, 0]);
});

test('a pledge that two servers see is won only on the one it names', async () => {
  const [ours, other] = [setup(), setup(undefined, undefined, generateSecretKey())];
  for (const s of [ours, other]) {
    await s.scorer.handleEvent(pledgeEvent(keys.a));
    await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
    expect((await s.get('/v1/stations?bbox=-90,38,-89,39')).some((v: { prices: unknown[] }) => v.prices.length > 0)).toBe(true);
  }
  expect(ours.claims()).toHaveLength(1);
  expect(other.claims()).toEqual([]);
  expect(await other.get(`/v1/claims?pledger=${A}`)).toEqual([]);
});

test('the same pledge twice is one pledge', async () => {
  const s = setup();
  const pledge = pledgeEvent(keys.a);
  await s.scorer.handleEvent(pledge);
  expect(await s.scorer.handleEvent(pledge)).toBe('duplicate');
  expect(await s.pot()).toEqual([500, 1]);
});

test('a live pledge must be dated now', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(pledgeEvent(keys.a, { at: NOW - 601 }))).toBe('dropped_clock');
});

test('only the pledger can cancel, and only before it is won', async () => {
  const s = setup();
  const [first, second] = [pledgeEvent(keys.a), pledgeEvent(keys.a, { sats: 700 })];
  for (const p of [first, second]) await s.scorer.handleEvent(p);
  await s.scorer.handleEvent(deletion(keys.b, first.id));
  expect(await s.pot()).toEqual([1200, 2]);
  await s.scorer.handleEvent(deletion(keys.a, first.id));
  expect(await s.pot()).toEqual([700, 1]);

  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  expect(s.claims()).toHaveLength(1);
  await s.scorer.handleEvent(deletion(keys.a, second.id));
  expect(await s.get(`/v1/claims?pledger=${A}`)).toHaveLength(1);
});

test('an expired pledge leaves the pot but is still won by a report sent in time', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { days: 1 }));
  s.setTime(NOW + DAY);
  expect(await s.pot()).toEqual([0, 0]);
  await s.scorer.handleBacklog([reportEvent(keys.b, { at: NOW + DAY - 30 })]);
  expect(s.claims()).toHaveLength(1);
});

test('a report sent after a pledge expired does not win it by saying the price was seen before', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { days: 1 }));
  s.setTime(NOW + DAY + 60);
  const late = buildReportTemplate({
    stationId: 'osm:node/1', lat: 38.5267, lon: -89.8419, observedAt: NOW + DAY - 60, createdAt: NOW + DAY + 60, prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }],
  });
  expect(await s.scorer.handleEvent(finalizeEvent(late, keys.b))).toBe('processed');
  expect(s.claims()).toEqual([]);
});

/** Have someone report prices at the other station on some days before NOW. */
async function reportOn(s: ReturnType<typeof setup>, key: Uint8Array, daysAgo: number[]) {
  for (const ago of daysAgo) {
    s.setTime(NOW - ago * DAY);
    await s.scorer.handleEvent(reportEvent(key, { at: NOW - ago * DAY, stationId: 'osm:node/2' }));
  }
  s.setTime(NOW);
}

test.each([
  ['new keys', [], [], false, false],
  ['today and one other day', [8], [8], false, false],
  ['three days in a row', [2, 1], [2, 1], false, false],
  ['an established reporter', [8, 2], [], true, false],
  ['an established second person', [], [8, 2], false, true],
])('a claim says who is established: %s', async (_name, reporterDays, otherDays, reporterEstablished, confirmedByEstablished) => {
  const s = setup();
  await reportOn(s, keys.b, reporterDays);
  await reportOn(s, keys.c, otherDays);
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 61 }));
  expect(await s.get(`/v1/claims?pledger=${A}`)).toMatchObject([{ confirmed: true, reporterEstablished, confirmedByEstablished }]);
});

test('a blocked person vouches for nobody', async () => {
  const s = setup();
  await reportOn(s, keys.c, [8, 2]);
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 61 }));
  expect(await s.get(`/v1/claims?pledger=${A}`)).toMatchObject([{ confirmedByEstablished: true }]);
  block(s.db, [C], []);
  expect(await s.get(`/v1/claims?pledger=${A}`)).toMatchObject([{ confirmedByEstablished: false }]);
});

test('an established person who reports another price confirms nothing', async () => {
  const s = setup();
  await reportOn(s, keys.c, [9, 3, 2]);
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  const other = generateSecretKey();
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  await s.scorer.handleEvent(reportEvent(other, { at: NOW + 61 }));
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 62, mills: 3199 }));
  expect(await s.get(`/v1/claims?pledger=${A}`)).toMatchObject([{ confirmed: true, confirmedByEstablished: false }]);
});

test('the scorer key wins nothing', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(ourKey, { at: NOW + 60 }));
  expect(s.claims()).toEqual([]);
});

test('a claim says when a second person has confirmed the price', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  const confirmed = async () => (await s.get(`/v1/claims?pledger=${A}`))[0].confirmed;
  expect(await confirmed()).toBe(false);
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW + 61 }));
  expect(await confirmed()).toBe(true);
});

test('a report that confirms an earlier price wins a claim that is confirmed from the start', async () => {
  const s = setup();
  await s.scorer.handleEvent(reportEvent(keys.c, { at: NOW }));
  await s.scorer.handleEvent(pledgeEvent(keys.a));
  s.setTime(NOW + 60);
  await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  expect((await s.get(`/v1/claims?pledger=${A}`))[0]).toMatchObject({ reporter: B, confirmed: true });
});

describe('payment', () => {
  async function won(providerOf?: ProviderLookup) {
    const s = setup(undefined, providerOf);
    await s.scorer.handleEvent(pledgeEvent(keys.a));
    s.setTime(NOW + 60);
    await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
    const status = async () => (await s.get(`/v1/claims?pledger=${A}`))[0].status;
    return { ...s, status, claim: { id: s.claims()[0]!.id, reporter: B, sats: 500 } };
  }

  test('a valid receipt marks the claim paid', async () => {
    const s = await won();
    expect(await s.status()).toBe('unpaid');
    await s.scorer.handleEvent(zapReceipt(provider, keys.a, s.claim));
    expect(await s.status()).toBe('paid');
    expect(await s.get(`/v1/pledgers/${A}`)).toEqual({ open: 0, paid: 1, lapsed: 0, verified: false });
  });

  test('a receipt from the wrong provider does not, and does not block a real one', async () => {
    const s = await won();
    await s.scorer.handleEvent(zapReceipt(keys.a, keys.a, s.claim));
    expect(await s.status()).toBe('unpaid');
    await s.scorer.handleEvent(zapReceipt(provider, keys.a, s.claim));
    expect(await s.status()).toBe('paid');
  });

  test('a receipt waits while the provider cannot be reached', async () => {
    let up = false;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await won(async () => {
      if (!up) throw new Error('timeout');
      return getPublicKey(provider);
    });
    await s.scorer.handleEvent(zapReceipt(provider, keys.a, s.claim));
    expect(await s.status()).toBe('unpaid');
    up = true;
    await s.scorer.checkReceipts();
    expect(await s.status()).toBe('paid');
    log.mockRestore();
  });

  test('a paid reward is listed without who paid whom, and an unpaid one is not', async () => {
    const s = await won();
    expect(await s.get('/v1/rewards-paid')).toEqual({ count: 0, sats: 0, recent: [] });
    await s.scorer.handleEvent(zapReceipt(provider, keys.a, s.claim));
    const paid = await s.get('/v1/rewards-paid');
    expect(paid).toMatchObject({ count: 1, sats: 500, recent: [{ sats: 500 }] });
    expect(paid.recent[0].paidAt).toBeGreaterThan(0);
    expect(JSON.stringify(paid)).not.toMatch(new RegExp(`${A}|${B}|${s.claim.id}`));
  });

  test('a receipt is also collected from other relays, while the claim is unpaid', async () => {
    const s = await won();
    const asked: string[][] = [];
    const find = async (ids: string[]) => {
      asked.push(ids);
      return [reportEvent(keys.c, { at: NOW }), zapReceipt(provider, keys.a, s.claim)];
    };
    await s.scorer.collectReceipts(find);
    expect(await s.status()).toBe('paid');
    await s.scorer.collectReceipts(find);
    expect(asked).toEqual([[s.claim.id]]);
    expect(s.db.prepare('SELECT count(*) FROM reports').pluck().get()).toBe(1); // only receipts are taken from there
  });

  test('a claim unpaid for over 14 days counts against the pledger', async () => {
    const s = await won();
    s.setTime(NOW + 60 + 14 * DAY);
    expect(await s.status()).toBe('unpaid');
    s.setTime(NOW + 61 + 14 * DAY);
    expect(await s.status()).toBe('lapsed');
    expect(await s.get(`/v1/pledgers/${A}`)).toEqual({ open: 0, paid: 0, lapsed: 1, verified: false });
  });
});

describe('verified pledgers', () => {
  /** A has had claims: each entry is the reporter and whether A paid. The reporters have reported on some days. */
  function history(entries: [reporter: string, paid: boolean][], days = 3) {
    const s = setup();
    const claim = s.db.prepare(
      "INSERT INTO claims (id, pledge_id, report_id, pledger, reporter, station_id, sats, created_at, fuel, payment, mills, confirmed, paid_at) VALUES (?, ?, 'r', ?, ?, 'osm:node/1', 21, ?, 'regular', 'credit', 2899, 0, ?)",
    );
    s.db.pragma('foreign_keys = OFF');
    entries.forEach(([reporter, paid], i) => claim.run(`c${i}`, `p${i}`, A, reporter, NOW - 20 * DAY, paid ? NOW : null));
    const report = s.db.prepare("INSERT INTO reports (id, pubkey, created_at, json) VALUES (?, ?, ?, '{}')");
    const line = s.db.prepare("INSERT INTO line_results (report_id, fuel, payment, accepted) VALUES (?, 'regular', 'credit', 1)");
    for (const who of new Set(entries.map(([reporter]) => reporter))) {
      for (let day = 0; day < days; day++) {
        report.run(`${who}${day}`, who, NOW - (30 - day * 4) * DAY);
        line.run(`${who}${day}`);
      }
    }
    s.db.pragma('foreign_keys = ON');
    return s;
  }
  const paidTo = (...people: string[]): [string, boolean][] => people.map((p) => [p, true]);
  const verified = async (entries: [string, boolean][]) => (await history(entries).get(`/v1/pledgers/${A}`)).verified;

  test.each<[string, [string, boolean][], boolean]>([
    ['three people', paidTo('x', 'y', 'z'), true],
    ['two people', paidTo('x', 'y'), false],
    ['one person many times', paidTo('x', 'x', 'x', 'x', 'x'), false],
    ['three people, but not a fourth', [...paidTo('x', 'y', 'z'), ['w', false]], false],
    ['nine claims of ten', [...paidTo('x', 'y', 'z', 'x', 'y', 'z', 'x', 'y', 'z'), ['w', false]], true],
  ])('who paid %s: %j gives %s', async (_name, entries, expected) => expect(await verified(entries)).toBe(expected));

  test('paying keys that were only just made earns nothing', async () => {
    expect((await history(paidTo('x', 'y', 'z'), 2).get(`/v1/pledgers/${A}`)).verified).toBe(false);
  });

  test('a claim that is not due yet does not count against anyone', async () => {
    const s = history(paidTo('x', 'y', 'z'));
    await s.scorer.handleEvent(pledgeEvent(keys.a));
    s.setTime(NOW + 60);
    await s.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
    expect(await s.get(`/v1/pledgers/${A}`)).toMatchObject({ paid: 3, lapsed: 0, verified: true });
  });

  test('a station says how much of its pot is verified, and lists that first', async () => {
    const s = history(paidTo('x', 'y', 'z'));
    await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 100 }));
    await s.scorer.handleEvent(pledgeEvent(keys.c, { sats: 5000 }));
    const view = (await s.get('/v1/stations?bbox=-90,38,-89,39')).find((v: { id: string }) => v.id === 'osm:node/1');
    expect(view).toMatchObject({ potSats: 5100, verifiedSats: 100, pledgeCount: 2 });
    expect((await s.get('/v1/pledges?station=osm:node/1')).map((p: { sats: number }) => p.sats)).toEqual([100, 5000]);
  });
});

test('a restart keeps pledges and claims, and publishes nothing', async () => {
  const first = setup();
  await first.scorer.handleEvent(pledgeEvent(keys.a));
  await first.scorer.handleEvent(pledgeEvent(keys.c, { fuel: 'diesel', sats: 42 }));
  first.setTime(NOW + 60);
  await first.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }));
  const second = setup(first.db);
  second.setTime(NOW + 60);
  second.scorer.replay();
  expect(await second.pot()).toEqual([42, 1]);
  expect(await second.get(`/v1/claims?pledger=${A}`)).toEqual(await first.get(`/v1/claims?pledger=${A}`));
  expect(second.published).toEqual([]);
});

test('a backlog in any order gives the same result as live', async () => {
  const s = setup();
  s.setTime(NOW + 5000);
  const [kept, cancelled] = [pledgeEvent(keys.a), pledgeEvent(keys.c)];
  await s.scorer.handleBacklog([
    reportEvent(keys.b, { at: NOW + 60 }),
    finalizeEvent({ kind: 5, created_at: NOW + 30, content: '', tags: [['e', cancelled.id]] }, keys.c),
    cancelled,
    kept,
  ]);
  expect(s.claims().map((e) => e.tags[0]![1])).toEqual([kept.id]);
});

test('open pledges list their size and the pledger’s record', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 100 }));
  await s.scorer.handleEvent(pledgeEvent(keys.c, { sats: 900, fuel: 'diesel' }));
  const list = await s.get('/v1/pledges?station=osm:node/1');
  expect(list.map((p: { pubkey: string; sats: number; fuel: string | null }) => [p.pubkey, p.sats, p.fuel])).toEqual([[C, 900, 'diesel'], [A, 100, null]]);
  expect(list[0].record).toEqual({ open: 1, paid: 0, lapsed: 0, verified: false });
});

test('a person can list their own open pledges', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 100 }));
  await s.scorer.handleEvent(pledgeEvent(keys.c, { sats: 200 }));
  expect((await s.get(`/v1/pledges?pledger=${A}`)).map((p: { sats: number }) => p.sats)).toEqual([100]);
});

test('each pledge comes with its station, so the app can show where it was', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 100 }));
  const [pledge] = await s.get(`/v1/pledges?pledger=${A}`);
  expect(pledge.station).toMatchObject({ id: 'osm:node/1', potSats: 100 });
});

test('bounties lists every station with sats waiting, wherever it is', async () => {
  const s = setup();
  expect(await s.get('/v1/bounties')).toEqual([]);
  await s.scorer.handleEvent(pledgeEvent(keys.a, { sats: 100 }));
  await s.scorer.handleEvent(pledgeEvent(keys.c, { sats: 200 }));
  const found = await s.get('/v1/bounties');
  expect(found.map((v: { id: string; potSats: number; pledgeCount: number }) => [v.id, v.potSats, v.pledgeCount])).toEqual([['osm:node/1', 300, 2]]);
});

test.each(['/v1/pledges', '/v1/pledges?pledger=x', `/v1/pledges?station=osm:node/1&pledger=${A}`, '/v1/pledges?station=x', '/v1/claims', '/v1/claims?pledger=x', `/v1/claims?pledger=${A}&reporter=${B}`, '/v1/pledgers/x'])(
  '%s is refused',
  async (url) => expect((await setup().get(url)).statusCode).toBe(400),
);
