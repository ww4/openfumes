import type { ClaimView } from '@openfumes/scorer/views';
import { useEffect } from 'react';
import { useWalletState, WalletNotice } from '../wallet/WalletNotice.js';
import { ClaimPrompt } from './ClaimPrompt.js';
import type { OwedClaim } from './useOwedClaims.js';

interface Props {
  owed: OwedClaim[];
  walletConnected: boolean;
  onPay: (claim: ClaimView) => Promise<void>;
  onResolve: (claim: ClaimView, wasPaid: boolean) => Promise<void>;
  onConnect: () => void;
}

/** The claims a person has to decide on, and whether their wallet can pay them right now. */
export function Claims({ owed, walletConnected, onPay, onResolve, onConnect }: Props) {
  const { state, check } = useWalletState(walletConnected && owed.length > 0);
  // It answered a moment ago and not when it was asked to pay, so say so here as well.
  const slept = owed.some((o) => o.outcome === 'wallet_silent');
  useEffect(() => { if (slept) check(); }, [slept, check]);
  if (owed.length === 0) return null;
  return (
    <>
      <WalletNotice state={state} onCheck={check} />
      {owed.map(({ claim, outcome, retryAt }) => (
        <ClaimPrompt
          key={claim.id}
          claim={claim}
          outcome={outcome}
          retryAt={retryAt}
          walletConnected={walletConnected}
          wallet={state?.kind === 'ready' ? 'ready' : state === null || state.kind === 'checking' ? 'checking' : 'unavailable'}
          onPay={() => onPay(claim)}
          onResolve={(wasPaid) => onResolve(claim, wasPaid)}
          onConnect={onConnect}
        />
      ))}
    </>
  );
}
