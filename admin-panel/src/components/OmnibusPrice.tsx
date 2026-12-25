'use client';

/**
 * OmnibusPrice Component
 * Displays lowest price from last 30 days as required by EU Omnibus Directive (2019/2161)
 * Shows ONLY when sale_price is active (public discount announcement)
 */

import { useEffect, useState } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { Tooltip } from '@/components/ui/Tooltip';
import { buyerPrice } from '@/lib/fx/buyer';
import type { BuyerQuote } from '@/lib/fx/buyer';

interface OmnibusPriceProps {
  productId: string;
  currentPrice: number;
  currency: string;
  /** False until the buyer currency is known. */
  ready?: boolean;
  quote?: BuyerQuote | null;
  showAlways?: boolean; // Force display (for admin preview, testing)
}

interface LowestPriceData {
  lowestPrice: number | null;
  currency: string | null;
  effectiveFrom: string | null;
  showOmnibus: boolean;
}

export default function OmnibusPrice({
  productId,
  currency,
  ready = true,
  quote,
  showAlways = false
}: OmnibusPriceProps) {
  const t = useTranslations('checkout');
  const tCurrency = useTranslations('buyerCurrency');
  const locale = useLocale();
  const [lowestPriceData, setLowestPriceData] = useState<LowestPriceData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchLowestPrice() {
      try {
        const response = await fetch(`/api/products/${productId}/lowest-price`, {
          signal: controller.signal,
        });
        if (response.ok) {
          const data = await response.json();
          setLowestPriceData(data);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        console.error('Failed to fetch Omnibus price:', error);
      } finally {
        setLoading(false);
      }
    }

    fetchLowestPrice();
    return () => controller.abort();
  }, [productId]);

  // Don't show anything while loading
  if (loading || !ready) {
    return null;
  }

  // Don't show if API says not to show (no active sale_price)
  if (!showAlways && (!lowestPriceData || !lowestPriceData.showOmnibus)) {
    return null;
  }

  // Don't show if no lowest price data
  if (!lowestPriceData || lowestPriceData.lowestPrice === null) {
    return null;
  }

  // Format price using Intl.NumberFormat
  const lowest = lowestPriceData.lowestPrice;
  const own = lowestPriceData.currency || quote?.base || currency;
  const format = (amount: number, code: string) => new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(amount);
  // Same rate and price endings as the current price; a history in another currency stays as recorded.
  const converted = quote && own === quote.base;

  return (
    <div
      className="text-sm text-sf-muted mt-2 flex items-center gap-1"
      data-testid="omnibus-price"
    >
      <span>{t('lowestPriceLabel')}: {converted
        ? `${format(buyerPrice(lowest, quote), quote.currency)} ${tCurrency('omnibusEquivalent', { amount: format(lowest, own) })}` : format(lowest, own)}</span>
      <Tooltip
        content={
          <>
            <p className="font-semibold text-white mb-2">{t('lowestPriceTooltipTitle')}</p>
            <p className="mb-2">{t('lowestPriceTooltipDescription')}</p>
            <p className="text-xs text-sf-muted">{t('lowestPriceTooltipDisclaimer')}</p>
          </>
        }
        side="top-start"
        className="z-10 w-80 p-4 bg-gray-900 border border-gray-700 rounded-lg text-sm text-gray-300"
        showArrow={false}
      >
        <button
          type="button"
          aria-label={t('lowestPriceTooltipTitle')}
          className="cursor-help text-sf-muted hover:text-sf-body transition-colors"
        >
          <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
          </svg>
        </button>
      </Tooltip>
    </div>
  );
}
