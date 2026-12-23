import type { ClaimView } from '@openfumes/scorer/views';
import { useState } from 'react';
import { config } from '../config.js';
import type { Identity } from '../identity/identity.js';
import { post, rewardText } from '../report/share.js';
import { RewardCoin } from '../ui/RewardCoin.js';
import { CountUp } from './CountUp.js';
import { totalSats } from './useRewardNews.js';

interface Props {
  identity: Identity;
  news: ClaimView[];
  onSeen: (claims: ClaimView[]) => void;
}

/**
 * The card for rewards that were paid: a coin flips into place, and it offers to post the news to the person's own
 * Nostr feed. Nothing is posted unless they tap. The post is shown first and names no station, since it would tell
 * their followers where they were.
 */
export function RewardArrived({ identity, news, onSeen }: Props) {
  const [state, setState] = useState<'offer' | 'posting' | 'failed' | 'posted'>('offer');

  if (state === 'posted' && news.length === 0) return <p className="notice" role="status">Posted to your Nostr feed.</p>;
  if (news.length === 0) return null;

  const text = rewardText(news, config.publicUrl);
  const share = async () => {
    setState('posting');
    try {
      await post(identity, text);
      onSeen(news);
      setState('posted');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="reward-card">
      <section className="claim" aria-label="Reward paid">
        <div className="reward-card-head">
          <span className="reward-card-coin">
            <RewardCoin />
            <svg className="reward-card-sparks" viewBox="-50 -50 100 100" aria-hidden="true">
              {[30, 90, 150, 210, 270, 330].map((turn) => <path key={turn} d="M0-40v-7" transform={`rotate(${turn})`} />)}
            </svg>
          </span>
          <div>
            <p className="reward-card-sats"><CountUp sats={totalSats(news)} delay={420} /></p>
            <p>{news.length === 1 ? `Paid for your report at ${news[0]!.stationName}` : `Paid for ${news.length} reports`}</p>
          </div>
        </div>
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
          <button type="button" className="button secondary" disabled={state === 'posting'} onClick={() => onSeen(news)}>{identity.fresh ? 'OK' : 'No thanks'}</button>
        </div>
      </section>
    </div>
  );
}
