import { formatSats } from '../format.js';
import { AUTO_COIN, COIN_BOLT, COIN_BOX, COIN_LOOKS, COIN_RINGS } from './coin.js';

type Kind = 'verified' | 'pledge' | 'auto';

/**
 * Sats on offer: a coin and a number. Gold for a verified pledger, grey for others, and a bronze outline for watch-list
 * rewards, which rise a little each day.
 */
export function Reward({ sats, verified, auto = false }: { sats: number; verified: boolean; auto?: boolean }) {
  const kind: Kind = auto ? 'auto' : verified ? 'verified' : 'pledge';
  const middle = COIN_BOX / 2;
  const said = { verified: 'reward', pledge: 'reward, not verified', auto: 'reward from a watch list, rising daily' }[kind];
  return (
    <span className={`reward reward-${kind}`}>
      <span className="visually-hidden">{formatSats(sats)} {said}</span>
      <span aria-hidden="true">
        <svg viewBox={`0 0 ${COIN_BOX} ${COIN_BOX}`}>
          {kind === 'auto' ? (
            <>
              <circle cx={middle} cy={middle} r={AUTO_COIN.r} fill="none" stroke={AUTO_COIN.color} strokeWidth={AUTO_COIN.width} />
              <polygon points={COIN_BOLT.join(' ')} fill={AUTO_COIN.color} />
            </>
          ) : (
            <>
              {COIN_RINGS.map(({ r, part }) => <circle key={r} cx={middle} cy={middle} r={r} fill={COIN_LOOKS[kind === 'verified' ? 'gold' : 'grey'][part]} />)}
              <polygon points={COIN_BOLT.join(' ')} fill={COIN_LOOKS[kind === 'verified' ? 'gold' : 'grey'].bolt} />
            </>
          )}
        </svg>
        {sats.toLocaleString('en-US')}
      </span>
    </span>
  );
}
