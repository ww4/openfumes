import { stationGeohash, type Payment, type PriceLine, type Report } from '@openfumes/protocol';
import { applyMove, applyReport, currentKey, emptyState, stationState, totals, type ScoringContext, type ScoringState } from './index.js';

const T = 1796850000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const [A, B, C, SCORER] = ['a', 'b', 'c', 'f'].map((k) => k.repeat(64)) as [string, string, string, string];
const ctx: ScoringContext = {
  stations: new Map([
    ['osm:node/1', { id: 'osm:node/1', name: 'One', brand: null, lat: 38.5267, lon: -89.8419, region: 'PADD2' }],
  ]),
  reference: (_region, fuel) => (fuel === 'regular' ? 3000 : null),
  scorerPubkey: SCORER,
};

let nextId = 0;
function report(pubkey: string, mills: number, observedAt: number, opts: Partial<Report> & { payment?: Payment } = {}): Report {
  const { payment = 'credit', ...rest } = opts;
  return {
    id: String(++nextId).padStart(64, '0'),
    pubkey,
    createdAt: observedAt,
    stationId: 'osm:node/1',
    geohash: 'zzzzzz',
    observedAt,
    currency: 'USD',
    unit: 'gal',
    prices: [{ fuel: 'regular', mills, payment }],
    ...rest,
  };
}

function play(reports: Report[], from: ScoringState = emptyState()) {
  let state = from;
  const results = reports.map((r) => {
    const result = applyReport(state, r, ctx);
    state = result.state;
    return result;
  });
  return { state, results, last: results.at(-1)! };
}

const short = (awards: { pubkey: string; reason: string; points: number }[]) =>
  awards.map((a) => `${a.pubkey[0]} ${a.reason} ${a.points}`);

describe('the scripted sequence from the plan', () => {
  const t5 = T + 9000 + HOUR;
  const t6 = t5 + 30 * HOUR;
  const t7 = t6 + 80 * HOUR;
  const reports = [
    report(A, 2899, T),
    report(A, 2899, T + 3600),
    report(B, 2890, T + 7200),
    report(C, 2899, T + 9000),
    report(C, 2899, t5),
    report(A, 3099, t6),
    report(B, 3199, t7),
    report(C, 3099, t7 - HOUR, { createdAt: t7 + 60 }),
    report(SCORER, 3299, t7 + 2 * HOUR),
  ];
  const { state, results } = play(reports);

  test.each([
    [1, ['a price_change 30'], { mills: 2899, status: 'reported', reporter: A, observedAt: T }],
    [2, [], { mills: 2899, status: 'reported', reporter: A, observedAt: T + 3600 }],
    [3, ['b confirmation 3', 'a confirmed_bonus 5'], { mills: 2890, status: 'confirmed', reporter: B }],
    [4, ['c confirmation 3'], { mills: 2899, status: 'confirmed', reporter: C }],
    [5, [], { mills: 2899, status: 'confirmed', reporter: C, observedAt: t5 }],
    [6, ['a price_change 20'], { mills: 3099, status: 'reported', reporter: A }],
    [7, ['b price_change 30'], { mills: 3199, status: 'reported', reporter: B }],
    [9, [], { mills: 3299, status: 'reported', reporter: SCORER }],
  ])('step %i', (step, awards, price) => {
    const result = results[step - 1]!;
    expect(short(result.awards)).toEqual(awards);
    expect(result.station?.prices).toEqual([expect.objectContaining(price)]);
  });

  test('step 8, a late arrival that does not match, changes nothing', () => {
    expect(results[7]).toMatchObject({ awards: [], station: null, rejected: [] });
    expect(results[7]!.accepted).toHaveLength(1);
  });

  test('the bonus names the report that earned it, not the one that confirmed it', () => {
    expect(results[2]!.awards.map((a) => a.reportId)).toEqual([reports[2]!.id, reports[0]!.id]);
  });

  test('totals after step 7', () => {
    const t = totals(results[6]!.state);
    expect([A, B, C].map((k) => t.get(k))).toEqual([
      { points: 55, accepted: 3 },
      { points: 33, accepted: 2 },
      { points: 3, accepted: 2 },
    ]);
  });

  test('a replay gives the same results', () => {
    expect(play(reports).results).toEqual(results);
    expect(stationState(play(reports).state, 'osm:node/1')).toEqual(stationState(state, 'osm:node/1'));
  });
});

test('a report with one good and one bad line is split', () => {
  const good: PriceLine = { fuel: 'regular', mills: 2899, payment: 'credit' };
  const bad: PriceLine = { fuel: 'diesel', mills: 28990, payment: 'credit' };
  const { last } = play([report(A, 0, T, { prices: [bad, good] })]);
  expect(last.accepted).toEqual([good]);
  expect(last.rejected).toEqual([{ line: bad, reason: 'out_of_band' }]);
  expect(totals(last.state).get(A)).toEqual({ points: 30, accepted: 1 });
});

test('when every line is rejected nothing changes', () => {
  const before = play([report(A, 2899, T)]).state;
  const result = applyReport(before, report(B, 28990, T + 60), ctx);
  expect(result.station).toBeNull();
  expect(result.state).toBe(before);
  expect(totals(result.state).has(B)).toBe(false);
});

test('applying a report leaves the input state as it was', () => {
  const before = play([report(A, 2899, T)]).state;
  const next = report(B, 2899, T + HOUR);
  const first = applyReport(before, next, ctx);
  expect(stationState(before, 'osm:node/1')?.prices[0]?.reporter).toBe(A);
  expect(applyReport(before, next, ctx)).toEqual(first);
});

test('unknown stations have no state', () => {
  expect(stationState(emptyState(), 'osm:node/1')).toBeNull();
});

test('the geohash comes from the station list, not from the reporter', () => {
  expect(play([report(A, 2899, T)]).last.station?.geohash).toBe(stationGeohash(38.5267, -89.8419));
});

test('cash and credit prices are separate, listed in a fixed order', () => {
  const { last, results } = play([
    report(A, 2799, T, { payment: 'cash' }),
    report(B, 2899, T + 60),
  ]);
  expect(short(results[1]!.awards)).toEqual(['b price_change 30']);
  expect(last.station?.prices.map((p) => [p.payment, p.mills, p.status])).toEqual([
    ['credit', 2899, 'reported'],
    ['cash', 2799, 'reported'],
  ]);
});

test('a price replaced within 24 hours earns the base points', () => {
  expect(short(play([report(A, 2899, T), report(B, 3099, T + HOUR)]).last.awards)).toEqual(['b price_change 10']);
});

test('the same key is throttled for 30 minutes at one station, fuel and payment type', () => {
  const { results } = play([
    report(A, 2899, T),
    report(A, 3099, T + 1799),
    report(A, 3099, T + 1799, { payment: 'cash' }),
    report(A, 3099, T + 1800),
  ]);
  expect(results.map((r) => r.rejected[0]?.reason)).toEqual([undefined, 'throttled', undefined, undefined]);
});

test('a confirmation is paid again only after 12 hours', () => {
  const { results } = play([
    report(A, 2899, T),
    report(B, 2899, T + HOUR),
    report(A, 2899, T + 2 * HOUR),
    report(B, 2899, T + 3 * HOUR),
    report(A, 2899, T + 4 * HOUR),
    report(B, 2899, T + 13 * HOUR),
  ]);
  expect(results.map((r) => short(r.awards))).toEqual([
    ['a price_change 30'],
    ['b confirmation 3', 'a confirmed_bonus 5'],
    ['a confirmation 3'],
    [],
    [],
    ['b confirmation 3'],
  ]);
});

test('a late arrival that matches confirms the current price without replacing it', () => {
  const { last } = play([report(A, 2899, T), report(B, 2890, T - HOUR, { createdAt: T + HOUR })]);
  expect(short(last.awards)).toEqual(['b confirmation 3', 'a confirmed_bonus 5']);
  expect(last.station?.prices).toEqual([expect.objectContaining({ mills: 2899, reporter: A, status: 'confirmed' })]);
});

test('a match observed more than 24 hours away does not confirm, and the bonus still goes to the start of the run', () => {
  const { results } = play([
    report(A, 2899, T),
    report(B, 2899, T + DAY + 1),
    report(C, 2899, T + DAY + HOUR),
  ]);
  expect(short(results[1]!.awards)).toEqual(['b confirmation 3']);
  expect(results[1]!.station?.prices[0]?.status).toBe('reported');
  expect(short(results[2]!.awards)).toEqual(['c confirmation 3', 'a confirmed_bonus 5']);
});

test('a match at exactly 24 hours confirms', () => {
  expect(play([report(A, 2899, T), report(B, 2899, T + DAY)]).last.station?.prices[0]?.status).toBe('confirmed');
});

test('a price 14 days old no longer counts, so repeating it earns change points and starts a new run', () => {
  const { results } = play([
    report(A, 2899, T),
    report(A, 2899, T + 14 * DAY),
    report(B, 2899, T + 14 * DAY + HOUR),
  ]);
  expect(results.slice(1).map((r) => short(r.awards))).toEqual([
    ['a price_change 30'],
    ['b confirmation 3', 'a confirmed_bonus 5'],
  ]);
});

test('amounts match up to 11 mills apart', () => {
  expect(short(play([report(A, 2899, T), report(B, 2888, T + HOUR)]).last.awards)[0]).toBe('b confirmation 3');
  expect(short(play([report(A, 2899, T), report(B, 2887, T + HOUR)]).last.awards)[0]).toBe('b price_change 10');
});

test('reports observed at the same second are ordered by createdAt, then id', () => {
  const at = { observedAt: T };
  const byTime = play([report(A, 2899, T, { createdAt: T + 5 }), report(B, 3099, T, { ...at, createdAt: T + 4 })]);
  expect(byTime.last.station).toBeNull();
  const byId = play([
    report(A, 2899, T, { id: '2'.repeat(64) }),
    report(B, 3099, T, { id: '3'.repeat(64) }),
    report(C, 3199, T, { id: '1'.repeat(64) }),
  ]);
  expect(stationState(byId.state, 'osm:node/1')?.prices[0]?.reporter).toBe(B);
});

test('the scorer key confirms a price but is never paid, even as the start of a run', () => {
  const { results } = play([report(SCORER, 2899, T), report(B, 2899, T + HOUR)]);
  expect(results.map((r) => short(r.awards))).toEqual([[], ['b confirmation 3']]);
  expect(results[1]!.station?.prices[0]?.status).toBe('confirmed');
});

describe('moving to another key', () => {
  const points = (state: ScoringState, key: string) => totals(state).get(key)?.points ?? 0;
  const move = (state: ScoringState, from: string, to: string) => applyMove(state, from, to)!;

  test('points and reports move, and add to what the new key had', () => {
    const { state } = play([report(A, 2899, T), report(B, 2899, T, { payment: 'cash' })]);
    const moved = move(state, A, B);
    expect(totals(moved).get(B)).toEqual({ points: 60, accepted: 2 });
    expect(totals(moved).has(A)).toBe(false);
    expect(points(state, A)).toBe(30); // the state before is untouched
  });

  test('the new key cannot confirm what the old one reported', () => {
    const moved = move(play([report(A, 2899, T)]).state, A, B);
    const { last } = play([report(B, 2899, T + HOUR)], moved);
    expect(last.awards).toEqual([]);
    expect(last.station?.prices[0]?.status).toBe('reported');
  });

  test('nor can the old key confirm what the new one reports', () => {
    const moved = move(emptyState(), A, B);
    const { last } = play([report(B, 2899, T), report(A, 2899, T + HOUR)], moved);
    expect(last.awards).toEqual([]);
    expect(totals(last.state).get(B)).toEqual({ points: 30, accepted: 2 });
  });

  test('a bonus earned by an old report goes to the new key', () => {
    const moved = move(play([report(A, 2899, T)]).state, A, B);
    expect(short(play([report(C, 2899, T + HOUR)], moved).last.awards)).toEqual(['c confirmation 3', 'b confirmed_bonus 5']);
  });

  test('the two keys share one throttle and one confirmation limit', () => {
    const moved = move(play([report(A, 2899, T)]).state, A, B);
    expect(play([report(B, 3099, T + 60)], moved).last.rejected[0]?.reason).toBe('throttled');
    const confirmed = play([report(C, 2899, T), report(A, 2899, T + HOUR)]).state;
    expect(play([report(C, 2899, T + 2 * HOUR), report(B, 2899, T + 3 * HOUR)], move(confirmed, A, B)).last.awards).toEqual([]);
  });

  test('moves can follow one another, and every key leads to the last', () => {
    const state = move(move(play([report(A, 2899, T)]).state, A, B), B, C);
    expect([A, B, C].map((k) => currentKey(state, k))).toEqual([C, C, C]);
    expect(points(state, C)).toBe(30);
    expect(play([report(A, 2899, T + HOUR)], state).last.awards).toEqual([]);
  });

  test('a key moves once, and not to one that has itself moved', () => {
    const state = move(emptyState(), A, B);
    expect(applyMove(state, A, C)).toBeNull();
    expect(applyMove(state, B, A)).toBeNull();
    expect(applyMove(state, C, A)).toBeNull();
    expect(applyMove(state, C, C)).toBeNull();
  });

  test('one person can have at most 16 keys', () => {
    let state: ScoringState | null = emptyState();
    for (let i = 0; i < 15; i++) state = applyMove(state!, `k${i}`, 'root');
    expect(state).not.toBeNull();
    expect(applyMove(state!, 'k15', 'root')).toBeNull();
  });
});
