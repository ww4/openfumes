import type { Event, EventTemplate } from 'nostr-tools/pure';
import { SPEEDS } from './chargeReport.js';
import { KIND_POINTS } from './kinds.js';
import { chargerOf, chargerTags, fail, hex64, integer, isAboutCharger, one, parseEvent, stationOf, stationTags } from './tags.js';
import { AWARD_REASONS, isFuel, NAME_AWARD_REASONS, type ChargePoints, type NameAward, type PointsAward, type Result } from './types.js';

export function buildPointsTemplate(a: PointsAward | NameAward | ChargePoints, createdAt: number, rules: string): EventTemplate {
  return {
    kind: KIND_POINTS,
    created_at: createdAt,
    content: '',
    tags: [
      ['p', a.pubkey],
      ['e', a.reportId],
      ...('chargerId' in a ? [...chargerTags(a.chargerId), ['speed', a.speed]] : stationTags(a.stationId)),
      ...('fuel' in a ? [['fuel', a.fuel]] : []),
      // Without this, awards for a cash and a credit price in one report would be the same event.
      ...('payment' in a && a.payment === 'cash' ? [['payment', 'cash']] : []),
      ['points', String(a.points)],
      ['reason', a.reason],
      ['rules', rules],
    ],
  };
}

export function parsePoints(event: Event): Result<PointsAward | NameAward | ChargePoints> {
  return parseEvent(event, KIND_POINTS, () => {
    const reasonTag = one(event, 'reason');
    one(event, 'rules');
    const basics = {
      pubkey: hex64(one(event, 'p'), 'reporter'),
      reportId: hex64(one(event, 'e'), 'report id'),
      points: integer(one(event, 'points'), 'points'),
    };
    if (isAboutCharger(event)) {
      const chargerId = chargerOf(event);
      const speedTag = one(event, 'speed');
      return {
        ...basics,
        chargerId,
        speed: SPEEDS.find((s) => s === speedTag) ?? fail('unknown speed'),
        reason: AWARD_REASONS.find((r) => r === reasonTag) ?? fail('unknown reason'),
      };
    }
    const stationId = stationOf(event);
    const common = { ...basics, stationId };
    const nameReason = NAME_AWARD_REASONS.find((r) => r === reasonTag);
    if (nameReason) return { ...common, reason: nameReason };

    const reason = AWARD_REASONS.find((r) => r === reasonTag) ?? fail('unknown reason');
    const fuel = one(event, 'fuel');
    if (!isFuel(fuel)) fail('unknown fuel');
    const payment = event.tags.some((t) => t[0] === 'payment') ? one(event, 'payment') : 'credit';
    if (payment !== 'credit' && payment !== 'cash') fail('unknown payment type');
    return { ...common, fuel, payment, reason };
  });
}
