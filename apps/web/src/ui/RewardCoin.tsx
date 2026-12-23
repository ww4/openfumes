import { COIN_BOLT, COIN_BOX, COIN_LOOKS, COIN_RINGS } from './coin.js';

/** The reward coin by itself. Decoration, so it says nothing to a screen reader. */
export function RewardCoin({ look = 'gold' }: { look?: keyof typeof COIN_LOOKS }) {
  const middle = COIN_BOX / 2;
  return (
    <svg viewBox={`0 0 ${COIN_BOX} ${COIN_BOX}`} aria-hidden="true">
      {COIN_RINGS.map(({ r, part }) => <circle key={r} cx={middle} cy={middle} r={r} fill={COIN_LOOKS[look][part]} />)}
      <polygon points={COIN_BOLT.join(' ')} fill={COIN_LOOKS[look].bolt} />
    </svg>
  );
}
