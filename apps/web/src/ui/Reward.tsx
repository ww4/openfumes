import { formatSats } from '../format.js';
import { COIN_BOLT, COIN_BOX, COIN_LOOKS, COIN_RINGS } from './coin.js';

/** Sats on offer: a coin and a number. Grey when no verified pledger stands behind it. */
export function Reward({ sats, verified }: { sats: number; verified: boolean }) {
  const look = COIN_LOOKS[verified ? 'gold' : 'grey'];
  const middle = COIN_BOX / 2;
  return (
    <span className={`reward ${verified ? 'reward-verified' : ''}`}>
      <span className="visually-hidden">{formatSats(sats)} reward{verified ? '' : ', not verified'}</span>
      <span aria-hidden="true">
        <svg viewBox={`0 0 ${COIN_BOX} ${COIN_BOX}`}>
          {COIN_RINGS.map(({ r, part }) => <circle key={r} cx={middle} cy={middle} r={r} fill={look[part]} />)}
          <polygon points={COIN_BOLT.join(' ')} fill={look.bolt} />
        </svg>
        {sats.toLocaleString('en-US')}
      </span>
    </span>
  );
}
