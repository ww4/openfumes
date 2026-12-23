import type { ClaimView } from '@openfumes/scorer/views';
import { useEffect, useRef } from 'react';
import { RewardCoin } from '../ui/RewardCoin.js';
import { CountUp, mayMove } from './CountUp.js';
import { totalSats } from './useRewardNews.js';

/** Long enough to notice. The card in the You tab stays for whoever misses it. */
const SHOW_MS = 10_000;
/** Always this many, whatever the amount */
const COINS = 4;
const FLY_MS = 560;
const BETWEEN_MS = 130;

interface Props {
  rewards: ClaimView[];
  onOpen: () => void;
  onGone: () => void;
}

/** Says over any screen that a reward was paid: a few coins hop from the You tab to a score at the top. */
export function RewardPill({ rewards, onOpen, onGone }: Props) {
  const slot = useRef<HTMLSpanElement>(null);
  const coins = useRef<HTMLSpanElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    const timer = setTimeout(() => gone.current(), SHOW_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const from = document.querySelector('.tabs button:last-child')?.getBoundingClientRect();
    const to = slot.current?.getBoundingClientRect();
    if (!mayMove() || !from || !to || !coins.current) return;
    const [x, y] = [from.left + from.width / 2, from.top + from.height / 2];
    const [dx, dy] = [to.left + to.width / 2 - x, to.top + to.height / 2 - y];
    const flights = [...coins.current.children].map((coin, i) => {
      (coin as HTMLElement).style.translate = `${x}px ${y}px`;
      return coin.animate(
        [
          { transform: 'translate(-50%, -50%) rotateY(0deg)', opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { transform: `translate(calc(-50% + ${dx / 2 + 40 - i * 18}px), calc(-50% + ${dy / 2}px)) rotateY(${360 + i * 90}deg)`, offset: 0.5 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.8) rotateY(720deg)`, opacity: 1 },
        ],
        { duration: FLY_MS, delay: 200 + i * BETWEEN_MS, easing: 'ease-in-out' },
      );
    });
    return () => flights.forEach((f) => f.cancel());
  }, []);

  return (
    <>
      <div className="reward-pill" role="status">
        <button type="button" onClick={onOpen}>
          <span className="reward-pill-coin" ref={slot}><RewardCoin /></span>
          <span>
            <strong><CountUp sats={totalSats(rewards)} delay={680} /></strong>
            <span className="reward-pill-note">You got paid. Tap to see</span>
          </span>
        </button>
      </div>
      <span className="flying-coins" ref={coins} aria-hidden="true">{Array.from({ length: COINS }, (_, i) => <span key={i}><RewardCoin /></span>)}</span>
    </>
  );
}
