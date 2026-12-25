import { bountyListAddress, buildBountyListTemplate, buildFacilitiesTemplate, buildPledgeTemplate, buildReportTemplate } from '@openfumes/protocol';
import type { ClaimView } from '@openfumes/scorer/views';
import { clear } from 'idb-keyval';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { autoPay, DEFAULT_RULE, loadRule, saveRule, shouldAutoPay, type AutoPayDeps, type AutoPayRule } from './autopay.js';

const NOW = 1796850000;
const me = generateSecretKey();
const reporter = generateSecretKey();
const ALLOW: AutoPayRule = { whenConfirmed: true, minPoints: null, dailySats: 1000 };

function owed(sats = 500, key = me) {
  const pledge = finalizeEvent(buildPledgeTemplate({
    stationId: 'osm:node/1', lat: 38.5, lon: -89.8, scorer: 'f'.repeat(64), fuel: null, sats, createdAt: NOW - 100 - Math.floor(Math.random() * 1e6), expiresAt: NOW + 1000,
  }), key);
  const report = finalizeEvent(buildReportTemplate({
    stationId: 'osm:node/1', lat: 38.5, lon: -89.8, observedAt: NOW, createdAt: NOW, prices: [{ fuel: 'regular', mills: 3219, payment: 'credit' }],
  }), reporter);
  const claim: ClaimView = {
    id: 'a'.repeat(64), createdAt: NOW, pledgeId: pledge.id, reportId: report.id, pledger: getPublicKey(me), reporter: getPublicKey(reporter),
    stationId: 'osm:node/1', sats, stationName: 'Marathon', price: { fuel: 'regular', payment: 'credit', mills: 3219 }, confirmed: true,
    confirmedByEstablished: true, reporterPoints: 0, reporterEstablished: true, status: 'unpaid', paidAt: null,
  };
  return { pledge, report, claim };
}

function deps({ pledge, report }: ReturnType<typeof owed>, over: Partial<AutoPayDeps> = {}) {
  return { findEvents: async () => [report, pledge], findList: async () => null, ownKeys: async () => new Set([getPublicKey(me)]), pay: vi.fn(async () => 'paid' as const), invoicedSats: async () => null, now: () => NOW, ...over };
}

beforeEach(async () => {
  await clear();
  localStorage.clear();
});

test.each<[string, AutoPayRule, Parameters<typeof shouldAutoPay>[1], boolean]>([
  ['nothing is paid by default', DEFAULT_RULE, { confirmedByEstablished: true, reporterPoints: 9999, reporterEstablished: true }, false],
  ['an established person confirmed an established reporter', ALLOW, { confirmedByEstablished: true, reporterPoints: 0, reporterEstablished: true }, true],
  ['an established person confirmed a new key', ALLOW, { confirmedByEstablished: true, reporterPoints: 0, reporterEstablished: false }, false],
  ['only a new key confirmed it', ALLOW, { confirmedByEstablished: false, reporterPoints: 0, reporterEstablished: true }, false],
  ['enough points and a history', { ...ALLOW, whenConfirmed: false, minPoints: 100 }, { confirmedByEstablished: false, reporterPoints: 100, reporterEstablished: true }, true],
  ['points earned in a day', { ...ALLOW, whenConfirmed: false, minPoints: 100 }, { confirmedByEstablished: false, reporterPoints: 500, reporterEstablished: false }, false],
  ['too few points', { ...ALLOW, whenConfirmed: false, minPoints: 100 }, { confirmedByEstablished: true, reporterPoints: 99, reporterEstablished: true }, false],
])('the rule: %s', (_name, rule, facts, expected) => expect(shouldAutoPay(rule, facts)).toBe(expected));

test('a rule saved before there was a limit gets one', () => {
  expect(loadRule()).toEqual(DEFAULT_RULE);
  saveRule({ whenConfirmed: true, minPoints: 50 } as AutoPayRule);
  expect(loadRule()).toEqual({ whenConfirmed: true, minPoints: 50, dailySats: 1000 });
  localStorage.setItem('openfumes-autopay', '{');
  expect(loadRule()).toEqual(DEFAULT_RULE);
});

test('pays what was pledged', async () => {
  const o = owed();
  const d = deps(o);
  expect(await autoPay(o.claim, ALLOW, d)).toBe('paid');
  expect(d.pay).toHaveBeenCalledOnce();
});

test.each<[string, () => [ClaimView, ReturnType<typeof deps>]]>([
  ['asks for more than was pledged', () => { const o = owed(); return [{ ...o.claim, sats: 600 }, deps(o)]; }],
  ['is for another station', () => { const o = owed(); return [{ ...o.claim, stationId: 'osm:node/2' }, deps(o)]; }],
  ["is for someone else's pledge", () => { const o = owed(500, generateSecretKey()); return [o.claim, deps(o)]; }],
  ['names another pledge than the relay gives', () => { const o = owed(); return [{ ...o.claim, pledgeId: 'b'.repeat(64) }, deps(o)]; }],
  ['names a pledge nobody has', () => { const o = owed(); return [o.claim, deps(o, { findEvents: async () => [o.report] })]; }],
  ['pays someone other than who reported', () => { const o = owed(); return [{ ...o.claim, reporter: 'd'.repeat(64) }, deps(o)]; }],
  ['gives another price than was reported', () => { const o = owed(); return [{ ...o.claim, price: { ...o.claim.price!, mills: 2999 } }, deps(o)]; }],
  ['names a report nobody has', () => { const o = owed(); return [o.claim, deps(o, { findEvents: async () => [o.pledge] })]; }],
  ['comes while the relay is down', () => { const o = owed(); return [o.claim, deps(o, { findEvents: async () => { throw new Error('down'); } })]; }],
])('asks the person when a claim %s', async (_name, make) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const [claim, d] = make();
  expect(await autoPay(claim, ALLOW, d)).toBeNull();
  expect(d.pay).not.toHaveBeenCalled();
  warn.mockRestore();
});

test('stops at the daily limit, and goes on a day later', async () => {
  const [a, b, c] = [owed(600), owed(400), owed(21)];
  expect(await autoPay(a.claim, ALLOW, deps(a))).toBe('paid');
  expect(await autoPay(b.claim, ALLOW, deps(b))).toBe('paid');
  expect(await autoPay(c.claim, ALLOW, deps(c))).toBeNull();
  expect(await autoPay(c.claim, ALLOW, deps(c, { now: () => NOW + 86_401 }))).toBe('paid');
});

test('two at once cannot both take the last of the limit', async () => {
  const [a, b] = [owed(600), owed(600)];
  expect((await Promise.all([autoPay(a.claim, ALLOW, deps(a)), autoPay(b.claim, ALLOW, deps(b))])).sort()).toEqual([null, 'paid'].sort());
});

test('what was not paid does not count, and what may have been does', async () => {
  const [a, b, c] = [owed(1000), owed(1000), owed(21)];
  expect(await autoPay(a.claim, ALLOW, deps(a, { pay: async () => 'pay_failed' }))).toBe('pay_failed');
  expect(await autoPay(b.claim, ALLOW, deps(b, { pay: async () => 'already_in_progress' }))).toBe('already_in_progress');
  expect(await autoPay(c.claim, ALLOW, deps(c))).toBeNull();
});

function reward(opts: { sats?: number; capSats?: number; stations?: string[]; established?: boolean } = {}) {
  const { sats = 41, capSats = 100, stations = ['osm:node/1'], established = true } = opts;
  const { report, claim } = owed(sats);
  const list = finalizeEvent(buildBountyListTemplate({
    d: 'commute', createdAt: NOW - 100, scorer: 'f'.repeat(64), stations: stations as never, startSats: 21, dailySats: 10, maxSats: 210, afterS: 3 * 86_400, capSats, since: NOW - 1e6,
  }), me);
  const pledgeId = Math.random().toString(16).slice(2).padEnd(64, '0');
  return {
    claim: { ...claim, pledgeId, list: bountyListAddress({ pubkey: getPublicKey(me), d: 'commute' }), listMaxSats: 210, reporterEstablished: established },
    deps: { findEvents: async () => [report], findList: async () => list, ownKeys: async () => new Set([getPublicKey(me)]), pay: vi.fn(async (_most?: number) => 'paid' as const), invoicedSats: async (): Promise<number | null> => sats, now: () => NOW },
  };
}

test('a reward from a watch list is paid without asking to an established reporter, whatever the rule', async () => {
  const r = reward();
  expect(await autoPay(r.claim, DEFAULT_RULE, r.deps)).toBe('paid');
  const fresh = reward({ established: false });
  expect(await autoPay(fresh.claim, DEFAULT_RULE, fresh.deps)).toBeNull();
});

test('a reward the signed list does not cover is left to the person', async () => {
  const gone = reward({ stations: ['osm:node/2'] });
  expect(await autoPay(gone.claim, DEFAULT_RULE, gone.deps)).toBeNull();
  const tooMuch = reward({ sats: 211 });
  expect(await autoPay(tooMuch.claim, DEFAULT_RULE, tooMuch.deps)).toBeNull();
  const missing = reward();
  expect(await autoPay(missing.claim, DEFAULT_RULE, { ...missing.deps, findList: async () => null })).toBeNull();
});

test("this browser keeps to the list's monthly cap by its own count", async () => {
  const [a, b, c] = [reward({ sats: 41 }), reward({ sats: 41 }), reward({ sats: 41 })];
  expect(await autoPay(a.claim, DEFAULT_RULE, a.deps)).toBe('paid');
  expect(await autoPay(b.claim, DEFAULT_RULE, b.deps)).toBe('paid');
  expect(await autoPay(c.claim, DEFAULT_RULE, c.deps)).toBeNull();
  expect(c.deps.pay).not.toHaveBeenCalled();
});

test('a reward that a wallet service had rounded up counts as what was paid, and never goes past the cap', async () => {
  // The reporter's wallet service says it takes nothing under 90 sats. Anyone can run one that says so.
  const [a, b] = [reward({ sats: 21 }), reward({ sats: 21 })];
  expect(await autoPay(a.claim, DEFAULT_RULE, { ...a.deps, invoicedSats: async () => 90 })).toBe('paid');
  expect(a.deps.pay).toHaveBeenCalledExactlyOnceWith(100); // the cap, which is less than the 210 the list pays at most
  // 90 of the 100 are gone, so the next reward of 21 does not fit.
  expect(await autoPay(b.claim, DEFAULT_RULE, b.deps)).toBeNull();
  expect(b.deps.pay).not.toHaveBeenCalled();
});

test('while nothing says what the invoice was for, the most it could be is set aside', async () => {
  const [a, b] = [reward({ sats: 21 }), reward({ sats: 21 })];
  expect(await autoPay(a.claim, DEFAULT_RULE, { ...a.deps, pay: async () => 'already_in_progress', invoicedSats: async () => null })).toBe('already_in_progress');
  expect(await autoPay(b.claim, DEFAULT_RULE, b.deps)).toBeNull();
});

function owedAnswer(has = true, answerHas = has) {
  const pledge = finalizeEvent(buildPledgeTemplate({
    stationId: 'osm:node/1', lat: 38.5, lon: -89.8, scorer: 'f'.repeat(64), fuel: null, facility: 'trucks', sats: 300, createdAt: NOW - 100 - Math.floor(Math.random() * 1e6), expiresAt: NOW + 1000,
  }), me);
  const answer = finalizeEvent(buildFacilitiesTemplate({ stationId: 'osm:node/1', lat: 38.5, lon: -89.8, facilities: { trucks: answerHas }, forOsm: true, createdAt: NOW }), reporter);
  const claim: ClaimView = {
    id: 'a'.repeat(64), createdAt: NOW, pledgeId: pledge.id, reportId: answer.id, pledger: getPublicKey(me), reporter: getPublicKey(reporter),
    stationId: 'osm:node/1', sats: 300, stationName: 'Marathon', settled: { facility: 'trucks', has }, confirmed: true,
    confirmedByEstablished: true, reporterPoints: 0, reporterEstablished: true, status: 'unpaid', paidAt: null,
  };
  return { pledge, report: answer, claim };
}

test('pays a pledge for an answer when the signed answer says what the claim settled', async () => {
  const o = owedAnswer();
  const d = deps(o);
  expect(await autoPay(o.claim, ALLOW, d)).toBe('paid');
  const wrong = owedAnswer(true, false); // the claim says yes, the answer says no
  const dw = deps(wrong);
  expect(await autoPay(wrong.claim, ALLOW, dw)).toBeNull();
  expect(dw.pay).not.toHaveBeenCalled();
  // A price report cannot stand in for the answer
  const price = owed();
  const dp = deps({ ...o, report: price.report });
  expect(await autoPay({ ...o.claim, pledgeId: o.pledge.id, reportId: price.report.id }, ALLOW, dp)).toBeNull();
});
