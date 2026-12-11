import { AUTOPAY_MIN_POINTS } from '@openfumes/scoring';
import { useState } from 'react';
import { loadRule, saveRule } from '../pledge/pay.js';
import { clearConnection, saveConnection } from './nwc.js';

interface Props {
  connected: boolean;
  onChange: (connected: boolean) => void;
}

/** Let the person pick a wallet in Alby's connect window, and keep the connection it gives. */
async function chooseWallet(onSaved: () => void): Promise<void> {
  Object.assign(globalThis, { bcDarkMode: 'class' }); // its window then follows the app's theme instead of the device
  const wallet = await import('@getalby/bitcoin-connect');
  wallet.init({
    appName: 'OpenFumes',
    filters: ['nwc'],
    showBalance: false,
    autoConnect: false, // or a link could connect a stranger's wallet
    persistConnection: false, // kept by saveConnection instead
  });
  const stop = wallet.onConnected((provider) => {
    const uri = (provider as { client?: { nostrWalletConnectUrl?: string } }).client?.nostrWalletConnectUrl;
    stop();
    wallet.closeModal();
    wallet.disconnect();
    if (uri) void saveConnection(uri).then(onSaved);
  });
  wallet.launchModal();
}

export function WalletSettings({ connected, onChange }: Props) {
  const [rule, setRule] = useState(loadRule);
  const [failed, setFailed] = useState(false);
  const update = (part: Partial<typeof rule>) => {
    const next = { ...rule, ...part };
    setRule(next);
    saveRule(next);
  };

  return (
    <div className="stack" id="wallet">
      <h2>Paying others</h2>
      {connected ? (
        <>
          <p>A wallet is connected for paying your pledges. The connection stays in this browser.</p>
          <fieldset>
            <legend>Pay without asking when</legend>
            <label className="check">
              <input type="checkbox" checked={rule.whenConfirmed} onChange={(e) => update({ whenConfirmed: e.target.checked })} />
              a second person reported the same price
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={rule.minPoints !== null}
                onChange={(e) => update({ minPoints: e.target.checked ? AUTOPAY_MIN_POINTS : null })}
              />
              the reporter has at least {rule.minPoints ?? AUTOPAY_MIN_POINTS} points
            </label>
          </fieldset>
          <p className="muted">Otherwise you are asked first. Payments only happen while OpenFumes is open.</p>
          <button type="button" className="button secondary" onClick={() => void clearConnection().then(() => onChange(false))}>Disconnect wallet</button>
        </>
      ) : (
        <>
          <p>You only need this to pledge sats for a price. Connect a wallet that supports Nostr Wallet Connect, such as Alby Hub, and set a spending limit there. <a href="#faq/wallet">Which wallets work</a></p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setFailed(false);
              chooseWallet(() => onChange(true)).catch(() => setFailed(true));
            }}
          >
            Connect wallet
          </button>
          {failed && <p className="error" role="alert">The wallet window could not be loaded. Check your connection and try again.</p>}
        </>
      )}
    </div>
  );
}
