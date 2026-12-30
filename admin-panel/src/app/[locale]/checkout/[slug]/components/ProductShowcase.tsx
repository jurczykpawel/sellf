'use client';

import Image from 'next/image';
import { useMemo } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import MarkdownContent from '@/components/MarkdownContent';
import OmnibusPrice from '@/components/OmnibusPrice';
import PlayerstackEmbed from '@/components/player/PlayerstackEmbed';
import TrialTerms from '@/components/checkout/TrialTerms';
import { formatPrice } from '@/lib/constants';
import { parseVideoUrl } from '@/lib/videoUtils';
import { isPlayerstackPlatform } from '@/lib/playerstack';
import { formatRecurringProductPrice, formatBillingIntervalLabel, getVatDisplay } from '@/lib/product-pricing-display';
import { isSalePriceActive, getEffectiveUnitPrice } from '@/lib/services/omnibus';
import { PANEL_START_CLASSNAME } from '@/lib/two-column-layout';
import { getTrialDays } from '@/lib/checkout/trial-display';
import type { Product } from '@/types';
import type { TaxMode } from '@/lib/actions/shop-config';
import BundleContentsPreview from './BundleContentsPreview';
import { computeBundleAnchor } from '@/lib/services/bundle-pricing';
import type { BundleContents } from './BundleContentsPreview';
import { CurrencyHint, CurrencySelect } from './BuyerCurrencyControls';
import type { BuyerCurrency } from '@/hooks/useBuyerCurrency';
import { buyerPrice } from '@/lib/fx/buyer';

interface ProductShowcaseProps {
  /** Prices in the buyer currency. */
  product: Product;
  /** The same product in its own currency. */
  baseProduct?: Product;
  buyer?: BuyerCurrency;
  disabled?: boolean;
  taxMode?: TaxMode;
  /** Bundle components when product.is_bundle; renders the "includes" block. */
  bundleContents?: BundleContents;
  /** The buyer's trial as the checkout answered; the product's setting when not given. */
  trialDays?: number | null;
  trialAmount?: number;
  /** A coupon covers the whole cart: the price is struck and zero stands next to it. */
  freeWithCoupon?: boolean;
  /** The units at the sale price ran out while the page was open. */
  saleSoldOut?: boolean;
}

export default function ProductShowcase({ product, baseProduct = product, buyer, disabled, taxMode, bundleContents, trialDays: buyerTrialDays, trialAmount, freeWithCoupon, saleSoldOut }: ProductShowcaseProps) {
  const t = useTranslations('checkout');
  const tView = useTranslations('productView');
  const tCurrency = useTranslations('buyerCurrency');
  const locale = useLocale();
  const ready = buyer?.ready ?? true;
  const quote = buyer?.quote ?? null;
  const isSubscription = product.product_type === 'subscription';
  const trialDays = buyerTrialDays === undefined ? getTrialDays(product) : buyerTrialDays;
  const recurringPriceDisplay = formatRecurringProductPrice(product, locale);

  // Check if sale price is active (considers both time and quantity limits).
  // Reuses the shared helpers so display, charge and DB validation agree.
  const saleQuantitySold = product.sale_quantity_sold ?? 0;
  const saleQuantityLimit = product.sale_quantity_limit ?? null;
  const saleQuantityRemaining = saleQuantityLimit !== null ? saleQuantityLimit - saleQuantitySold : null;

  const isSaleActive =
    !isSubscription &&
    isSalePriceActive(
      product.sale_price ?? null,
      product.sale_price_until ?? null,
      saleQuantityLimit,
      saleQuantitySold,
    );

  // Determine effective price (sale price if active, otherwise regular price)
  const effectivePrice = isSaleActive ? getEffectiveUnitPrice(product) : product.price;

  const grossPrice = effectivePrice;
  const vatDisplay = getVatDisplay({
    taxMode,
    vatRate: product.vat_rate,
    vatExempt: product.vat_exempt,
    vatExemptNote: product.vat_exempt_note,
    // A free product (0) shows no VAT label; a subscription's amount is its recurring price.
    amount: isSubscription ? product.recurring_price ?? 0 : grossPrice,
    priceIncludesVat: product.price_includes_vat,
    allowCustomPrice: product.allow_custom_price,
  });

  const parsedVideo = useMemo(
    () => product.preview_video_url ? parseVideoUrl(product.preview_video_url) : null,
    [product.preview_video_url]
  );
  const canRenderPreviewVideo = Boolean(
    product.preview_video_url &&
    parsedVideo?.isValid &&
    isPlayerstackPlatform(parsedVideo.platform)
  );

  return (
    <div className={PANEL_START_CLASSNAME}>
      {/* Product Video / Image */}
      {canRenderPreviewVideo && product.preview_video_url ? (
        <div className="relative w-full aspect-video mb-6 rounded-2xl overflow-hidden bg-black">
          <PlayerstackEmbed
            url={product.preview_video_url}
            title={product.name}
            config={product.preview_video_config}
          />
        </div>
      ) : product.image_url ? (
        <div className="relative w-full aspect-video mb-6 rounded-2xl overflow-hidden bg-sf-raised">
          <Image
            src={product.image_url}
            alt={product.imageAlt ?? product.name}
            fill
            className="object-cover"
            priority
            unoptimized
          />
        </div>
      ) : (
        /* Placeholder when no image or video */
        <div className="relative w-full aspect-video mb-6 rounded-2xl overflow-hidden bg-sf-accent-soft flex items-center justify-center border border-sf-border">
          <span className="text-9xl opacity-50">{product.icon}</span>
        </div>
      )}

      {/* Product Header */}
      <div className="flex items-start justify-between mb-6">
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-2">
            <span className="text-4xl">{product.icon}</span>
            <h1 className="text-2xl lg:text-3xl font-bold text-sf-heading leading-tight">
              {product.name}
            </h1>
          </div>
          {product.description && (
            <p className="text-sf-body text-sm leading-relaxed">
              {product.description}
            </p>
          )}
        </div>
      </div>

      {/* Price Display - Hide when Pay What You Want is enabled */}
      {!product.event_mode && !product.allow_custom_price && (
        <div className="mb-8">
          {/* Strikethrough regular price if on sale */}
          {isSaleActive && (!quote || product.price > grossPrice) && (
            <div className={`text-2xl font-medium text-sf-muted mb-1 ${ready ? 'line-through' : ''}`}>
              {ready ? formatPrice(product.price, product.currency, locale) : '\u00a0'}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
          <div data-testid="product-price-display" aria-busy={!ready} className="text-5xl font-bold text-sf-heading mb-2 tracking-tight">
            {!ready ? '\u00a0' : freeWithCoupon && !isSubscription && grossPrice > 0 ? <>
              <s className="mr-3 inline-block whitespace-nowrap text-2xl font-medium text-sf-muted">{formatPrice(grossPrice, product.currency, locale)}</s>
              <span className="inline-block whitespace-nowrap">{formatPrice(0, product.currency, locale)}</span>
            </> : trialDays ? `${t('trial.today')}: ${formatPrice(0, product.currency, locale)}` : recurringPriceDisplay ?? (grossPrice === 0 ? tView('free') : formatPrice(grossPrice, product.currency, locale))}
          </div>
          {buyer && <CurrencySelect buyer={buyer} disabled={disabled} />}
          </div>
          {(!ready || (buyer && buyer.options.length > 1)) && <div className="min-h-5 text-sm text-sf-muted">
            {quote && tCurrency('equivalent', { amount: formatPrice(getEffectiveUnitPrice(baseProduct), quote.base, locale) })}
          </div>}
          {trialDays && <TrialTerms days={trialDays} amount={trialAmount ?? product.recurring_price ?? 0} currency={product.currency} intervalLabel={formatBillingIntervalLabel(product.billing_interval, product.billing_interval_count, locale)} />}

          {vatDisplay.kind === 'rate' && (
            <div className="text-sm text-sf-muted">
              {trialDays && `${t('trial.after')}: `}{t('includingVat', { defaultValue: 'including VAT' })} {vatDisplay.rate}%
            </div>
          )}
          {vatDisplay.kind === 'rate_added' && (
            <div className="text-sm text-sf-muted">
              {trialDays && `${t('trial.after')}: `}+ {t('vat', { defaultValue: 'VAT' })} {vatDisplay.rate}%
            </div>
          )}
          {vatDisplay.kind === 'exempt' && (
            <div className="text-sm text-sf-muted">
              {trialDays && `${t('trial.after')}: `}{t('vatExempt')}{vatDisplay.note && ` (${vatDisplay.note})`}
            </div>
          )}

          {/* Sale end date */}
          {isSaleActive && product.sale_price_until && (
            <div className="text-sm text-sf-warning mt-2 flex items-center gap-1">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {t('saleEndsAt', {
                date: new Date(product.sale_price_until).toLocaleString(locale, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'UTC',
                  timeZoneName: 'short',
                })
              })}
            </div>
          )}

          {/* Remaining quantity at sale price */}
          {isSaleActive && saleQuantityRemaining !== null && saleQuantityRemaining > 0 && (
            <div className="text-sm text-sf-warning mt-2 flex items-center gap-1" data-testid="sale-quantity-remaining">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              {t('saleQuantityRemaining', {
                defaultValue: 'Only {count} left at this price!',
                count: saleQuantityRemaining
              })}
            </div>
          )}

          {/* EU Omnibus Directive - Lowest price from last 30 days */}
          {!isSubscription && !saleSoldOut && (
            <div className="mt-3">
              <OmnibusPrice
                productId={product.id}
                currentPrice={grossPrice}
                currency={product.currency}
                ready={ready}
                quote={quote}
              />
            </div>
          )}
          {buyer && <CurrencyHint buyer={buyer} />}
        </div>
      )}

      {/* Long Description with Markdown Support */}
      {product.long_description && (
        <div className="mb-8">
          <MarkdownContent>{product.long_description}</MarkdownContent>
        </div>
      )}

      {/* Features Sections */}
      {product.features && product.features.length > 0 && (
        <div className="space-y-6">
          {product.features.map((featureSection, sectionIndex) => {
            // Graceful fallback: skip plain strings (invalid data from before validation was added)
            if (typeof featureSection === 'string' || !featureSection || typeof featureSection !== 'object') {
              return null;
            }
            const section = featureSection as { title?: string; items?: string[] };
            if (!section.title || !Array.isArray(section.items)) {
              return null;
            }
            return (
              <div key={sectionIndex} className="space-y-3">
                <h3 className="text-xl font-bold text-sf-heading">
                  {section.title}
                </h3>
                <ul className="space-y-2">
                  {section.items.map((item, itemIndex) => (
                    <li
                      key={itemIndex}
                      className="flex items-start gap-3 text-sf-body"
                    >
                      <svg
                        className="w-5 h-5 text-sf-success flex-shrink-0 mt-0.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                      <span>{typeof item === 'string' ? item : String(item)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {/* Bundle contents + adaptive savings (only for bundles with components) */}
      {ready && bundleContents && (
        <div className="mt-8">
          {/* The saving follows the price shown here, which drops the sale once its units run out. */}
          <BundleContentsPreview
            currency={product.currency}
            components={bundleContents.components}
            anchor={computeBundleAnchor(getEffectiveUnitPrice(product), [{
              price: quote ? buyerPrice(bundleContents.anchor.componentsSum, quote) : bundleContents.anchor.componentsSum, currency: product.currency }], product.currency)}
          />
        </div>
      )}
    </div>
  );
}
