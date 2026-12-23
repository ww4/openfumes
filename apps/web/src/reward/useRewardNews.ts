import type { ClaimView } from '@openfumes/scorer/views';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getClaims } from '../api/client.js';
import { unixNow } from '../format.js';
import type { Identity } from '../identity/identity.js';
import { loadSetting, saveSetting } from '../settings.js';

const CHECK_MS = 5 * 60_000;
/** Rewards paid longer ago than this are no news */
const NEWS_S = 7 * 86_400;
const MAX_KEPT = 200;
/** Claims whose card the person has answered */
const SEEN = 'rewards-seen';
/** Claims that were announced over the app, whether or not the person noticed */
const ANNOUNCED = 'rewards-announced';

function load(name: string): string[] {
  try {
    const saved: unknown = JSON.parse(loadSetting(name) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Add claims to a list, reading it again first, since another tab may have added some. */
function add(name: string, claims: ClaimView[]): string[] {
  const next = [...new Set([...load(name), ...claims.map((c) => c.id)])].slice(-MAX_KEPT);
  saveSetting(name, JSON.stringify(next));
  return next;
}

export interface RewardNews {
  /** Rewards that were paid lately and not answered yet. They stay in the You tab until they are */
  news: ClaimView[];
  /** Those among them that were not announced yet */
  fresh: ClaimView[];
  onSeen: (claims: ClaimView[]) => void;
  onAnnounced: (claims: ClaimView[]) => void;
}

/** Rewards that this person was paid. Looks when the app opens or comes back, and now and then while it is open. */
export function useRewardNews(identity: Identity | null): RewardNews {
  const [won, setWon] = useState<ClaimView[]>([]);
  const [seen, setSeen] = useState(() => load(SEEN));
  const [announced, setAnnounced] = useState(() => load(ANNOUNCED));
  const pubkey = identity?.pubkey;

  useEffect(() => {
    setWon([]);
    if (!pubkey) return;
    let current = true;
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      getClaims({ reporter: pubkey }).then(({ data }) => { if (current) setWon(data); }, () => {}); // asked again later
    };
    look();
    document.addEventListener('visibilitychange', look);
    const timer = setInterval(look, CHECK_MS);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', look);
      clearInterval(timer);
    };
  }, [pubkey]);

  const news = useMemo(
    () => won.filter((c) => c.status === 'paid' && c.paidAt !== null && c.paidAt > unixNow() - NEWS_S && !seen.includes(c.id)),
    [won, seen],
  );
  const fresh = useMemo(() => news.filter((c) => !announced.includes(c.id)), [news, announced]);
  return {
    news,
    fresh,
    onSeen: useCallback((claims: ClaimView[]) => setSeen(add(SEEN, claims)), []),
    onAnnounced: useCallback((claims: ClaimView[]) => setAnnounced(add(ANNOUNCED, claims)), []),
  };
}

export const totalSats = (claims: ClaimView[]) => claims.reduce((sum, c) => sum + c.sats, 0);
