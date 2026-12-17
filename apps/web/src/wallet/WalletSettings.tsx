import { AUTOPAY_MIN_POINTS, ESTABLISHED_MIN_DAYS } from '@openfumes/scoring';
import { useEffect, useState } from 'react';
import { loadRule, saveRule } from '../pledge/autopay.js';
import { clearConnection, readBudget, saveConnection, type Budget } from './nwc.js';

interface Props {
  connected: boolean;
  onChange: (connected: boolean) => void;
}

/** What a new connection may spend in a month unless the person says otherwise, in sats */
const DEFAULT_LIMIT = 10_000;
/** Only what paying a pledge needs, and asking what is left of the limit */
const METHODS = ['pay_invoice', 'get_budget', 'get_info'] as const;

/**
 * Let the person pick a wallet in Alby's connect window, and keep the connection it gives. Wallets that make the
 * connection themselves, such as Alby Hub, are asked for one that can spend at most `limitSats` a month and do nothing
 * else. A connection pasted in comes with whatever limit its wallet gave it.
 */
async function chooseWallet(limitSats: number, onSaved: () => void): Promise<void> {
  Object.assign(globalThis, { bcDarkMode: 'class' }); // its window then follows the app's theme instead of the device
  const wallet = await import('@getalby/bitcoin-connect');
  wallet.init({
    appName: 'OpenFumes',
    filters: ['nwc'],
    showBalance: false,
    autoConnect: false, // or a link could connect a stranger's wallet
    persistConnection: false, // kept by saveConnection instead
    providerConfig: {
      nwc: { authorizationUrlOptions: { name: 'OpenFumes', requestMethods: [...METHODS], maxAmount: limitSats, budgetRenewal: 'monthly' } },
    },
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
  const [monthly, setMonthly] = useState(String(DEFAULT_LIMIT));
  const [budget, setBudget] = useState<Budget | null>(null);
  useEffect(() => {
    if (!connected) return setBudget(null);
    let current = true;
    void readBudget().then((b) => { if (current) setBudget(b); });
    return () => { current = false; };
  }, [connected]);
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
          <BudgetNote budget={budget} />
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
          <p>You only need this to pledge sats for a price. Connect a wallet that supports Nostr Wallet Connect, such as Alby Hub. <a href="#faq/wallet">Which wallets work</a></p>
          <label>
            Let OpenFumes spend at most this many sats a month
            <input type="text" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value.replace(/\D/g, '').slice(0, 7))} />
          </label>
          <p className="muted">Your wallet keeps to this, so a bug or an attack in this app could never take more. Wallets that connect with one click, such as Alby Hub, are asked for it. With a connection you paste in, set the limit in your wallet. After connecting, this page says what limit your wallet keeps to.</p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setFailed(false);
              chooseWallet(Number(monthly) || DEFAULT_LIMIT, () => onChange(true)).catch(() => setFailed(true));
            }}
            disabled={monthly === '' || Number(monthly) < 21}
          >
            Connect wallet
          </button>
          {failed && (
            <div className="error stack" role="alert">
              <p>The wallet window could not be loaded. OpenFumes may have been updated since this page was opened, or you were signed out. Reload the page and try again.</p>
              <button type="button" className="button secondary" onClick={() => location.reload()}>Reload</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What the wallet says this connection may spend. No limit is a risk worth saying so. */
function BudgetNote({ budget }: { budget: Budget | null }) {
  if (budget === null) return <p className="muted">Asking your wallet about its spending limit…</p>;
  if (budget.kind === 'limited') {
    const period = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[budget.renewal];
    return (
      <p>
        Your wallet lets OpenFumes spend at most {budget.totalSats.toLocaleString('en-US')} sats{period ? ` a ${period}` : ' in all'}.
        {' '}{budget.usedSats.toLocaleString('en-US')} sats are spent{budget.renewsAt ? `, until ${new Date(budget.renewsAt * 1000).toLocaleDateString()}` : ''}.
      </p>
    );
  }
  return (
    <p className="warning" role="status">
      {budget.kind === 'unlimited' ? 'Your wallet says this connection has no spending limit.' : 'Your wallet does not say whether this connection has a spending limit.'}
      {' '}Set one in your wallet, or disconnect and connect again with one click from Alby Hub, which sets one for you. That way a bug or an attack in this app could never empty your wallet.
    </p>
  );
}
