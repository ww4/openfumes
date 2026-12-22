import { AUTOPAY_MIN_POINTS, ESTABLISHED_MIN_DAYS } from '@openfumes/scoring';
import { useEffect, useState } from 'react';
import { loadRule, saveRule } from '../pledge/autopay.js';
import { checkWallet, clearConnection, readBudget, saveConnection, type Budget, type WalletCheck } from './nwc.js';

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
          <CheckWallet />
          <h4>When someone wins one of your pledges</h4>
          <p>
            OpenFumes asks you before it pays, so you can look at the price first. You can let it pay on its own when the
            reporter is a regular: someone who has reported prices on {ESTABLISHED_MIN_DAYS} different days, over a week or more.
          </p>
          <fieldset>
            <legend className="visually-hidden">Pay a regular without asking</legend>
            <label className="check">
              <input type="checkbox" checked={rule.whenConfirmed} onChange={(e) => update({ whenConfirmed: e.target.checked })} />
              <span>Pay without asking when another regular reported the same price</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={rule.minPoints !== null}
                onChange={(e) => update({ minPoints: e.target.checked ? AUTOPAY_MIN_POINTS : null })}
              />
              <span>Pay without asking when the reporter has {rule.minPoints ?? AUTOPAY_MIN_POINTS} points or more</span>
            </label>
          </fieldset>
          {(rule.whenConfirmed || rule.minPoints !== null) && (
            <label>
              Pay at most this many sats a day without asking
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
            Regulars are harder to fake than new accounts, but nothing proves that someone was at the pump. Payments only go
            out while OpenFumes is open, and the daily amount counts for this browser only.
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

/** Tries the connection, and says which part of the way to the wallet does not work. */
function CheckWallet() {
  const [result, setResult] = useState<WalletCheck | 'checking' | 'failed' | null>(null);
  return (
    <>
      <button
        type="button"
        className="button secondary"
        disabled={result === 'checking'}
        onClick={() => {
          setResult('checking');
          checkWallet().then(setResult, () => setResult('failed'));
        }}
      >
        {result === 'checking' ? 'Checking your wallet…' : 'Check my wallet'}
      </button>
      <div role="status">{result !== null && result !== 'checking' && <CheckResult result={result} />}</div>
    </>
  );
}

function CheckResult({ result }: { result: WalletCheck | 'failed' }) {
  if (result === 'failed') return <p className="error">The check did not finish. Reload the page and try again.</p>;
  if (result.kind === 'ready') return <p>Your wallet answered, so it can be asked to pay. Nothing was paid.</p>;
  if (result.kind === 'cannot_pay') return <p className="error">Your wallet answered, but this connection isn't allowed to pay. Disconnect it and make one that can.</p>;
  const relays = result.relays.join(' or ');
  if (result.kind === 'relay_silent') {
    return <p className="error">We can't reach {relays}, which carries messages to your wallet. Check your internet connection. If you use a VPN, try it without.</p>;
  }
  return (
    <div className="stack">
      <p className="error">Your wallet doesn't answer. The way there works: {relays} answered.</p>
      <p>
        {result.lastSeen === null
          ? 'Your wallet has never announced itself there, so this connection may have been removed in the wallet.'
          : `Your wallet last announced itself there on ${new Date(result.lastSeen * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Many wallets do that each time they start.`}
      </p>
      <p><a href="#faq/wallet-silent">Why doesn't my wallet answer?</a></p>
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
  if (budget.kind === 'unknown') {
    // Some wallets, Primal among them, keep a limit on a connection without telling the app what it is.
    return (
      <p className="muted" role="status">
        Your wallet did not tell OpenFumes how much this connection may spend. Some wallets keep a limit without saying so.
        If you set one in your wallet when you made the connection, it still applies.
      </p>
    );
  }
  return (
    <p className="warning" role="status">
      Your wallet says this connection has no spending limit. Set one for it in your wallet, so that a bug or an attack in
      this app could never empty it.
    </p>
  );
}
