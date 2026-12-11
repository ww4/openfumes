import { AUTOPAY_MIN_POINTS, ESTABLISHED_MIN_DAYS } from '@openfumes/scoring';
import { useState } from 'react';
import { loadRule, saveRule } from '../pledge/autopay.js';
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
  const [limit, setLimit] = useState(String(rule.dailySats));
  const [failed, setFailed] = useState(false);
  const update = (part: Partial<typeof rule>) => {
    const next = { ...rule, ...part };
    setRule(next);
    saveRule(next);
  };

  return (
    <div className="stack">
      <h3>Paying others</h3>
      {connected ? (
        <>
          <p>A wallet is connected for paying your pledges. The connection stays in this browser.</p>
          <fieldset>
            <legend>Pay someone with a history here without asking when</legend>
            <label className="check">
              <input type="checkbox" checked={rule.whenConfirmed} onChange={(e) => update({ whenConfirmed: e.target.checked })} />
              someone else with a history here reported the same price
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={rule.minPoints !== null}
                onChange={(e) => update({ minPoints: e.target.checked ? AUTOPAY_MIN_POINTS : null })}
              />
              they have at least {rule.minPoints ?? AUTOPAY_MIN_POINTS} points
            </label>
          </fieldset>
          {(rule.whenConfirmed || rule.minPoints !== null) && (
            <label>
              At most this many sats in 24 hours, in this browser
              <input
                type="text"
                inputMode="numeric"
                value={limit}
                onChange={(e) => {
                  const text = e.target.value.replace(/\D/g, '').slice(0, 7);
                  setLimit(text);
                  update({ dailySats: Number(text) });
                }}
              />
            </label>
          )}
          <p className="muted">
            Otherwise you are asked first. A history here means prices reported on at least {ESTABLISHED_MIN_DAYS} different days, over a week or more. It
            makes cheating harder, but it does not prove that someone was at the station. Payments only happen while OpenFumes is open.
          </p>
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
