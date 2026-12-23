import { buildChargeReportTemplate, buildFacilitiesTemplate, buildReportTemplate, buildStationNameTemplate, type ChargeCost, type ChargerId, type Country, type Facilities, type NameEvidence, type PriceLine, type Speed, type StationId } from '@openfumes/protocol';
import { MAX_OBSERVED_AGE_S } from '@openfumes/scoring';
import { get, update } from 'idb-keyval';
import { finalizeEvent, type Event } from 'nostr-tools/pure';
import { giveBack, takePass } from '../anonymous/passes.js';
import type { Identity } from '../identity/identity.js';

/** A report waiting to be sent. Stored unsigned: the scorer only takes events signed within the last few minutes. */
export interface ReportDraft {
  localId: string;
  stationId: StationId;
  lat: number;
  lon: number;
  observedAt: number;
  prices: PriceLine[];
  /** Where the station is, which says what the prices are in. Left out in the United States. */
  country?: Country;
  stationName?: string;
  /** Where the station is, such as "Main Street, Springfield" */
  place?: string | null;
  /** Whether the person asked for this report to be posted to their Nostr feed */
  share?: boolean;
  /** Send it with a one-time pass instead of as the person. Never sent any other way. */
  anonymous?: boolean;
}

/** A station's name waiting to be sent */
export interface NameDraft {
  localId: string;
  stationId: StationId;
  lat: number;
  lon: number;
  observedAt: number;
  name: string;
  evidence: NameEvidence;
  /** Missing in drafts from before the app asked */
  forOsm?: boolean;
}

/** What someone saw at a station, waiting to be sent */
export interface FacilitiesDraft {
  localId: string;
  stationId: StationId;
  lat: number;
  lon: number;
  observedAt: number;
  facilities: Facilities;
  forOsm: boolean;
}

/** A charging price waiting to be sent */
export interface ChargeDraft {
  localId: string;
  chargerId: ChargerId;
  chargerName: string;
  lat: number;
  lon: number;
  observedAt: number;
  speed: Speed;
  cost: ChargeCost;
}

export type Draft = ReportDraft | NameDraft | FacilitiesDraft | ChargeDraft;

const KEY = 'outbox';

export async function pending(): Promise<Draft[]> {
  return (await get<Draft[]>(KEY)) ?? [];
}

export function enqueue(draft: Draft): Promise<void> {
  return update<Draft[]>(KEY, (drafts = []) => [...drafts, draft]);
}

function remove(localId: string): Promise<void> {
  return update<Draft[]>(KEY, (drafts = []) => drafts.filter((d) => d.localId !== localId));
}

let last: Promise<unknown> = Promise.resolve();

/**
 * Send every waiting draft. A draft leaves the outbox only when `publish` returns true, or once it is too old for the
 * scorer to accept. Runs one at a time, across tabs where the browser supports it, so no draft is sent twice.
 */
export function flush(
  identity: Identity,
  publish: (event: Event, apart: boolean) => Promise<boolean>,
  now: () => number,
  onSent: (draft: Draft) => Promise<void> = async () => {},
): Promise<{ sent: number; left: number }> {
  const work = () => flushOnce(identity, publish, now, onSent);
  const run = last.then(async () => (navigator.locks ? await navigator.locks.request('openfumes-outbox', work) : await work()));
  last = run.catch(() => {});
  return run;
}

function toTemplate(draft: Draft, createdAt: number) {
  if ('cost' in draft) return buildChargeReportTemplate({ ...draft, createdAt });
  if ('facilities' in draft) return buildFacilitiesTemplate({ ...draft, createdAt });
  if ('name' in draft) return buildStationNameTemplate({ ...draft, createdAt });
  const { stationId, lat, lon, observedAt, prices, country, stationName } = draft;
  return buildReportTemplate({ stationId, lat, lon, observedAt, prices, country, stationName, createdAt });
}

/** Sign a report with a key that is used once. Without a pass it waits, and is never signed as the person instead. */
async function sendAnonymously(draft: ReportDraft, publish: (event: Event, apart: boolean) => Promise<boolean>, now: () => number): Promise<boolean> {
  const spare = await takePass(now());
  if (!spare) return false;
  const { stationId, lat, lon, observedAt, prices, country, stationName } = draft;
  const createdAt = now();
  // To the minute. The second could be compared with something else the person did at that moment.
  const seen = Math.min(observedAt - (observedAt % 60), createdAt);
  const event = finalizeEvent(buildReportTemplate({ stationId, lat, lon, observedAt: seen, prices, country, stationName, createdAt, pass: spare.pass }), spare.secretKey);
  const sent = await publish(event, true).catch(() => false);
  if (!sent) await giveBack(spare);
  return sent;
}

async function flushOnce(
  identity: Identity,
  publish: (event: Event, apart: boolean) => Promise<boolean>,
  now: () => number,
  onSent: (draft: Draft) => Promise<void>,
) {
  let sent = 0;
  for (const draft of await pending()) {
    if (now() - draft.observedAt > MAX_OBSERVED_AGE_S) {
      await remove(draft.localId);
      continue;
    }
    try {
      if ('anonymous' in draft && draft.anonymous) {
        if (!(await sendAnonymously(draft, publish, now))) continue;
      } else if (!(await publish(await identity.sign(toTemplate(draft, now())), false))) continue;
    } catch (error) {
      console.warn('A draft could not be sent and stays queued:', error);
      continue;
    }
    await remove(draft.localId);
    sent++;
    await onSent(draft).catch((error: unknown) => console.warn('The draft was sent, but not what follows it:', error));
  }
  return { sent, left: (await pending()).length };
}
