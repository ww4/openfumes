import { convertMills, MAX_RATE_AGE_S, type Country, type ExchangeRate } from '@openfumes/protocol';
import { useEffect, useState } from 'react';
import { getExchangeRate } from './api/client.js';
import { unixNow } from './format.js';

const isRecent = ({ date }: ExchangeRate) => unixNow() - Date.parse(`${date}T00:00:00Z`) / 1000 <= MAX_RATE_AGE_S;

/**
 * The exchange rate, asked for only when `needed`: with stations on both sides of the border on the screen. Null until it is
 * there, and when there is no recent one. Then nothing is compared across the border.
 */
export function useRate(needed: boolean): ExchangeRate | null {
  const [rate, setRate] = useState<ExchangeRate | null>(null);
  useEffect(() => {
    if (!needed) return;
    let current = true;
    getExchangeRate().then(({ data }) => { if (current && data.rate && isRecent(data.rate)) setRate(data.rate); }, () => {});
    return () => { current = false; };
  }, [needed]);
  return needed ? rate : null;
}

/** About what a price is in the other country's units, for someone used to those */
export function convertedPrice(mills: number, from: Country, to: Country, rate: ExchangeRate): string {
  const there = convertMills(mills, from, to, rate);
  return to === 'US' ? `about US $${(there / 1000).toFixed(2)} a gallon` : `about ${(there / 10).toFixed(1)}¢/L Canadian`;
}

/** Whose rate it is and of which day. The Bank of Canada asks to be named. */
export function rateNote({ date }: ExchangeRate): string {
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return `Prices across the border are compared at the Bank of Canada's exchange rate of ${day}.`;
}
