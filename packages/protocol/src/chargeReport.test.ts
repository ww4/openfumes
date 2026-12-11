import { finalizeEvent, generateSecretKey, type EventTemplate } from 'nostr-tools/pure';
import { buildChargeReportTemplate, describeCost, parseChargeReport, type ChargeCost } from './index.js';

const key = generateSecretKey();
const build = (cost: ChargeCost) =>
  buildChargeReportTemplate({ chargerId: 'afdc:7', lat: 38.5, lon: -89.8, speed: 'fast', cost, observedAt: 1796850000, createdAt: 1796850100, chargerName: 'City Garage' });
const perKwh: ChargeCost = { unit: 'kwh', mills: 480, session: 1000 };

test('builds the tags the spec describes', () => {
  expect(build(perKwh)).toMatchObject({
    kind: 3666, created_at: 1796850100, content: '',
    tags: [
      ['i', 'afdc:7'], ['k', 'afdc'], ['g', expect.any(String)], ['observed_at', '1796850000'], ['speed', 'fast'],
      ['cost', 'kwh', '0.480'], ['cost', 'session', '1.000'], ['currency', 'USD'], ['client', 'openfumes'], ['t', 'openfumes'],
      ['alt', 'Fast charging at City Garage: $0.48 per kWh plus $1.00 to start'],
    ],
  });
});

test.each<[ChargeCost, string]>([
  [perKwh, '$0.48 per kWh plus $1.00 to start'],
  [{ unit: 'minute', mills: 255, session: 0 }, '$0.255 per minute'],
  [{ unit: 'hour', mills: 2000, session: 0 }, '$2.00 per hour'],
  [{ unit: 'free' }, 'free'],
])('round trip for %j', (cost, words) => {
  const parsed = parseChargeReport(finalizeEvent(build(cost), key));
  expect(parsed.ok && parsed.value).toMatchObject({ chargerId: 'afdc:7', speed: 'fast', cost, observedAt: 1796850000 });
  expect(describeCost(cost)).toBe(words);
});

test.each<[string, (t: EventTemplate) => void]>([
  ['a gas station id', (t) => { t.tags[0] = ['i', 'osm:node:1']; }],
  ['an unknown speed', (t) => { t.tags[4] = ['speed', 'warp']; }],
  ['an unknown unit', (t) => { t.tags[5] = ['cost', 'mile', '0.10']; }],
  ['a cost of nothing', (t) => { t.tags[5] = ['cost', 'kwh', '0.000']; }],
  ['no cost', (t) => { t.tags.splice(5, 2); }],
  ['two costs', (t) => { t.tags.push(['cost', 'hour', '1.00']); }],
  ['two session fees', (t) => { t.tags.push(['cost', 'session', '1.00']); }],
  ['free with a fee', (t) => { t.tags[5] = ['cost', 'free']; }],
  ['another currency', (t) => { t.tags[7] = ['currency', 'CAD']; }],
])('rejects %s', (_name, change) => {
  const tpl = build(perKwh);
  change(tpl);
  expect(parseChargeReport(finalizeEvent(tpl, key)).ok).toBe(false);
});
