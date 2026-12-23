import type { ClaimView } from '@openfumes/scorer/views';
import { useState } from 'react';
import { formatSats, unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { post, rewardText } from '../report/share.js';
import { loadSetting, saveSetting } from '../settings.js';
import { config } from '../config.js';

/** Rewards paid longer ago than this are no news */
const NEWS_S = 7 * 86_400;
const SEEN = 'rewards-seen';
const MAX_SEEN = 200;

function loadSeen(): string[] {
  try {
    const saved: unknown = JSON.parse(loadSetting(SEEN) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Says that rewards were paid, once, and offers to post that to the person's own Nostr feed. Nothing is posted unless
 * they tap. The post is shown first and names no station, since it would tell their followers where they were.
 */
export function RewardArrived({ identity, won }: { identity: Identity; won: ClaimView[] | null }) {
  const [seen, setSeen] = useState(loadSeen);
  const [state, setState] = useState<'offer' | 'posting' | 'failed' | 'posted'>('offer');
  const news = (won ?? []).filter((c) => c.status === 'paid' && c.paidAt !== null && c.paidAt > unixNow() - NEWS_S && !seen.includes(c.id));

  if (state === 'posted' && news.length === 0) return <p className="notice" role="status">Posted to your Nostr feed.</p>;
  if (news.length === 0) return null;

  const done = () => {
    // Read again, since another tab may have added some.
    const next = [...new Set([...loadSeen(), ...news.map((c) => c.id)])].slice(-MAX_SEEN);
    saveSetting(SEEN, JSON.stringify(next));
    setSeen(next);
  };
  const text = rewardText(news, config.publicUrl);
  const share = async () => {
    setState('posting');
    try {
      await post(identity, text);
      done();
      setState('posted');
    } catch {
      setState('failed');
    }
  };
  const sats = formatSats(news.reduce((sum, c) => sum + c.sats, 0));
  return (
    <section className="claim" aria-label="Reward paid">
      <p><strong>{news.length === 1 ? `You were paid ${sats} for your report at ${news[0]!.stationName}.` : `You were paid ${sats} for ${news.length} reports.`}</strong></p>
      {/* A new account has no followers, and may not be meant for posting. */}
      {!identity.fresh && (
        <>
          <p className="muted">Want to tell your followers? This would be posted from your account:</p>
          <blockquote className="post">{text}</blockquote>
        </>
      )}
      {state === 'failed' && <p className="error" role="alert">It could not be posted. Try again in a moment.</p>}
      <div className="actions">
        {!identity.fresh && <button type="button" className="button" disabled={state === 'posting'} onClick={() => void share()}>{state === 'posting' ? 'Posting…' : 'Share on Nostr'}</button>}
        <button type="button" className="button secondary" disabled={state === 'posting'} onClick={done}>{identity.fresh ? 'OK' : 'No thanks'}</button>
      </div>
    </section>
  );
}
