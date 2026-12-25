'use client';

/** Buyer currency of the product page: the server's offer, the buyer's choice and, once an order is open, its saved rate.
 * @see src/app/api/public/products/[slug]/currency/route.ts
 */
import { useCallback, useEffect, useState } from 'react';
import { BUYER_CURRENCY_COOKIE } from '@/lib/fx/buyer';
import type { BuyerQuote } from '@/lib/fx/buyer';
import type { CurrencyOffer } from '@/lib/fx/rates';
import type { CheckoutAmounts } from '@/lib/orders/checkout-order';

const TIMEOUT_MS = 4000;
const COOKIE_SECONDS = 180 * 24 * 3600;
/** The server refused the shown currency, or the amount no longer meets its minimum. */
export type CurrencyNotice = { kind: 'unavailable' | 'amount'; currency: string };

export function useBuyerCurrency(product: { slug: string; currency: string }, enabled: boolean) {
  const base = product.currency;
  const [offer, setOffer] = useState<CurrencyOffer | null>(null);
  const [ready, setReady] = useState(!enabled);
  const [currency, setCurrency] = useState(base);
  const [changed, setChanged] = useState(false);
  const [order, setOrder] = useState<CheckoutAmounts | null>(null);
  const [notice, setNotice] = useState<CurrencyNotice | null>(null);

  const read = useCallback(async (): Promise<CurrencyOffer | null> => {
    try {
      const response = await fetch(`/api/public/products/${encodeURIComponent(product.slug)}/currency`,
        { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const data = response.ok ? await response.json() as CurrencyOffer : null;
      return data?.base === base ? data : null;
    } catch { return null; }
  }, [product.slug, base]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void read().then(data => {
      if (!active) return;
      setOffer(data);
      if (data) setCurrency(data.currency);
      setReady(true);
    });
    return () => { active = false; };
  }, [enabled, read]);

  const saved = order?.currency === currency && order.fxRate && order.fxRateAt
    ? { currency, rate: order.fxRate, rounding: order.fxRounding === true, rateAt: order.fxRateAt } : null;
  const current = currency === base ? null : saved ?? offer?.currencies.find(item => item.currency === currency) ?? null;
  const quote: BuyerQuote | null = current && { base, currency, rate: current.rate, rounding: current.rounding };

  const choose = useCallback((next: string) => {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${BUYER_CURRENCY_COOKIE}=${next}; path=/; max-age=${COOKIE_SECONDS}; SameSite=Lax${secure}`;
    setCurrency(next);
    setChanged(true);
    setNotice(null);
  }, []);

  /** Back to the product currency; the buyer confirms the new price with another click on "Pay". */
  const refuse = useCallback((all: boolean) => {
    setNotice({ kind: 'unavailable', currency });
    setOffer(value => value && { ...value, currencies: all ? [] : value.currencies.filter(item => item.currency !== currency) });
    setCurrency(base);
    setChanged(true);
  }, [base, currency]);

  const refresh = useCallback(async () => {
    setChanged(true);
    setOrder(null);
    const data = await read();
    const offered = data?.currencies.some(item => item.currency === currency);
    setOffer(data);
    setNotice({ kind: offered ? 'amount' : 'unavailable', currency });
    if (!offered) setCurrency(base);
  }, [base, currency, read]);

  return {
    ready, base, currency, quote, order, changed, notice, choose, refuse, refresh, setOrder,
    rateAt: current?.rateAt ?? null,
    options: offer?.currencies.length ? [base, ...offer.currencies.map(item => item.currency)] : [],
    country: !changed && offer?.reason === 'country' && quote ? offer.country : null,
  };
}
export type BuyerCurrency = ReturnType<typeof useBuyerCurrency>;
