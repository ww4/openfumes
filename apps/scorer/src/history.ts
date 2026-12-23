import { parseChargeReport, parseReport, UNNAMED, type ChargerId, type StationId } from '@openfumes/protocol';
import type { Event } from 'nostr-tools/pure';
import type { Db } from './db.js';
import type { PastReport } from './views.js';

const SHOWN = 50;

interface Names {
  station: (id: StationId) => string | null;
  charger: (id: ChargerId) => string | null;
}

/** Reads what a person last reported. Anonymous reports are under keys of their own, so they are never among these. */
export function pastReports(db: Db, names: Names): (pubkey: string) => PastReport[] {
  const reports = db.prepare('SELECT id, json FROM reports WHERE pubkey = ? AND anonymous = 0 ORDER BY created_at DESC, seq DESC LIMIT ?');
  const lines = db.prepare('SELECT fuel, payment, accepted, reason FROM line_results WHERE report_id = ?');
  const points = db.prepare('SELECT coalesce(sum(points), 0) FROM awards WHERE report_id = ? AND pubkey = ?').pluck();
  const charges = db.prepare('SELECT id, json FROM charge_reports WHERE pubkey = ? ORDER BY created_at DESC, seq DESC LIMIT ?');
  const chargePoints = db.prepare('SELECT coalesce(sum(points), 0) FROM charge_awards WHERE report_id = ? AND pubkey = ?').pluck();
  type Row = { id: string; json: string };
  type Line = { fuel: string; payment: string; accepted: number; reason: string | null };

  return (pubkey) => {
    const found: PastReport[] = [];
    for (const { id, json } of reports.all(pubkey, SHOWN) as Row[]) {
      const parsed = parseReport(JSON.parse(json) as Event);
      if (!parsed.ok) continue; // only reports that passed are stored
      const { stationId, observedAt, prices, currency, unit } = parsed.value;
      const results = lines.all(id) as Line[];
      found.push({
        id, observedAt, place: names.station(stationId) ?? UNNAMED, points: points.get(id, pubkey) as number, currency, unit,
        prices: prices.map(({ fuel, payment, mills }) => {
          const result = results.find((l) => l.fuel === fuel && l.payment === payment);
          return { fuel, payment, mills, rejected: result?.accepted === 0 ? (result.reason as PastReport['prices'][number]['rejected']) : null };
        }),
        charge: null,
      });
    }
    for (const { id, json } of charges.all(pubkey, SHOWN) as Row[]) {
      const parsed = parseChargeReport(JSON.parse(json) as Event);
      if (!parsed.ok) continue;
      const { chargerId, observedAt, speed, cost } = parsed.value;
      found.push({ id, observedAt, place: names.charger(chargerId) ?? 'EV charger', points: chargePoints.get(id, pubkey) as number, prices: [], charge: { speed, cost } });
    }
    return found.sort((a, b) => b.observedAt - a.observedAt).slice(0, SHOWN);
  };
}
