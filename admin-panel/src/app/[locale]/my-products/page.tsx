'use client';

import Image from 'next/image';
import { useState, useEffect, useCallback } from 'react';
import Link from '@/components/ui/LocaleLink';
import { useTranslations, useLocale } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { PRODUCT_PUBLIC_COLUMNS_CSV } from '@/lib/product-columns';
import { useAuth } from '@/contexts/AuthContext';
import { minimumChargeAmount } from '@/lib/currency/minor-units';
import { filterActiveAccess } from '@/lib/access/filter-active';
import ExpiredAccess from '@/components/ExpiredAccess';
import { getExpiredAccess } from '@/lib/actions/expired-access';
import type { ExpiredEntry } from '@/lib/access/expired';
import DashboardLayout from '@/components/DashboardLayout';
import { getProductLocalizations } from '@/lib/actions/product-localization';
import { applyLocalized, LOCALIZATION_BATCH_SIZE } from '@/lib/products/localized-metadata';
import type { LocalizedProductText } from '@/lib/products/localized-metadata';

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  image_url: string | null;
  price: number;
  allow_custom_price?: boolean;
  custom_price_min?: number | null;
  currency: string;
  is_active: boolean;
  archived_at?: string | null;
  is_featured: boolean;
  created_at: string;
  product_type?: string | null;
  /** Alt text of the active locale; the product name is used when it is missing. */
  imageAlt?: string;
}

interface SubscriptionRef {
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
}

interface UserProductAccess {
  id: string;
  product: Product;
  granted_at: string;
  expires_at: string | null;
  subscription: SubscriptionRef | null;
}

function ProductImage({ src, alt, icon }: { src: string; alt: string; icon: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="h-40 flex items-center justify-center bg-sf-float">
        <span className="text-6xl">{icon || '📦'}</span>
      </div>
    );
  }

  return (
    <Image unoptimized loading="eager" width={400} height={160}
      src={src}
      alt={alt}
      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
      onError={() => setFailed(true)}
    />
  );
}

function formatDateLocalized(dateString: string, locale: string) {
  return new Date(dateString).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTimeLocalized(dateString: string, locale: string) {
  return new Date(dateString).toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatPriceLocalized(price: number | null, currency: string | null = 'USD', locale: string = 'en-US', naLabel = 'N/A', invalidLabel = 'Invalid Price') {
  if (price === null) return naLabel;
  const numericPrice = typeof price === 'string' ? parseFloat(price) : price;
  if (isNaN(numericPrice)) return invalidLabel;

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency || 'USD',
  }).format(numericPrice);
}

export default function MyProductsPage() {
  const { user, loading: authLoading } = useAuth();
  const t = useTranslations('myProducts');
  const tp = useTranslations('admin.products');
  const tv = useTranslations('variants');
  const locale = useLocale();
  const renewal = useTranslations('accessRenewal');
  const [expired, setExpired] = useState<ExpiredEntry[] | null>([]);
  const [userProducts, setUserProducts] = useState<UserProductAccess[]>([]);
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProductsData = useCallback(async () => {

    try {
      const supabase = await createClient();

    if (!user) {
      setLoading(false);
      return;
    }

      // Fetch user's product access with product details
      // Tip-jar purchases skipped — no content to consume, supporter list lives in /my-purchases.
      const { data: accessData, error: accessError } = await supabase
        .from('user_product_access')
        .select(`
          id,
          access_granted_at,
          access_expires_at,
          product:products!inner (
            id, name, slug, description, icon, image_url, price, currency,
            is_active, archived_at, is_featured, created_at, product_type, checkout_template
          ),
          subscription:subscriptions (
            status, cancel_at_period_end, current_period_end
          )
        `)
        .eq('user_id', user.id)
        .neq('product.checkout_template', 'tip-jar');

      if (accessError) throw accessError;

      type RawAccess = {
        access_expires_at: string | null;
        product: unknown;
        access_granted_at: string;
        subscription: SubscriptionRef | SubscriptionRef[] | null;
      };
      const transformedUserProducts: UserProductAccess[] = filterActiveAccess<RawAccess>((accessData || []) as RawAccess[])
        .map((a) => ({
          id: (a.product as unknown as Product).id,
          granted_at: a.access_granted_at,
          expires_at: a.access_expires_at,
          product: a.product as unknown as Product,
          subscription: Array.isArray(a.subscription) ? a.subscription[0] ?? null : a.subscription,
        }));

      const ownedProducts = transformedUserProducts;
      setExpired(await getExpiredAccess().catch(() => null));

      // "Discover more" products
      const { data: allProductsData } = await supabase
        .from('products')
        .select(PRODUCT_PUBLIC_COLUMNS_CSV)
        .eq('is_active', true)
        .eq('is_listed', true)
        .order('is_featured', { ascending: false })
        .order('price', { ascending: true });
      const discoverProducts = (allProductsData || []) as unknown as Product[];
      // Text in the active locale; every field without a translation keeps the canonical value.
      const productIds = [...new Set([...ownedProducts.map(a => a.product.id), ...discoverProducts.map(p => p.id)])];
      const batches = Array.from({ length: Math.ceil(productIds.length / LOCALIZATION_BATCH_SIZE) }, (_, i) => productIds.slice(i * LOCALIZATION_BATCH_SIZE, (i + 1) * LOCALIZATION_BATCH_SIZE));
      const localizations: Record<string, LocalizedProductText> = Object.assign({}, ...await Promise.all(batches.map(batch => getProductLocalizations(batch, locale))));
      setUserProducts(ownedProducts.map(a => ({ ...a, product: applyLocalized(a.product, localizations[a.product.id]) })));
      setAllProducts(discoverProducts.map(p => applyLocalized(p, localizations[p.id])));

    } catch (err) {
      const error = err as Error;
      setError(error.message || 'Failed to load products data.');
    } finally {
      setLoading(false);
    }
  }, [user, locale]);

  const requestKey = user?.id;
  const [previousKey, setPreviousKey] = useState(requestKey);
  if (previousKey !== requestKey) {
    setPreviousKey(requestKey);
    setLoading(true);
    setError(null);
  }

  const fetchProductsData = useCallback(() => {
    setLoading(true);
    setError(null);
    return loadProductsData();
  }, [loadProductsData]);

  useEffect(() => {
    if (!authLoading) {
      loadProductsData();
    }
  }, [authLoading, loadProductsData]);

  if (authLoading || loading) {
    return (
      <DashboardLayout user={user ? {
        email: user.email || '',
        id: user.id || ''
      } : null}>
        <div className="bg-sf-deep flex items-center justify-center min-h-96">
          <div className="text-center">
            <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-sf-accent mx-auto mb-4"></div>
            <p className="text-sf-body">{t('loadingProducts')}</p>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  if (error) {
    return (
      <DashboardLayout user={user ? {
        email: user.email || '',
        id: user.id || ''
      } : null}>
        <div className="bg-sf-deep flex items-center justify-center min-h-96">
          <div className="text-center p-4">
            <div className="text-sf-danger text-6xl mb-4">⚠️</div>
            <h1 className="text-2xl font-bold text-sf-heading mb-2">{t('errorTitle')}</h1>
            <p className="text-sf-body mb-6">{error}</p>
            <button
              onClick={fetchProductsData}
              className="px-6 py-3 bg-sf-accent-bg hover:bg-sf-accent-hover text-white rounded-full transition-colors active:scale-[0.98]"
            >
              {t('tryAgain')}
            </button>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  if (!user) {
    return (
      <DashboardLayout user={null}>
        <div className="bg-sf-deep flex items-center justify-center min-h-96">
          <div className="text-center p-4">
            <h2 className="text-2xl font-bold text-sf-heading mb-4">{t('accessRequired')}</h2>
            <p className="text-sf-body mb-6">{t('pleaseLoginToSeeProducts')}</p>
            <Link
              href="/login"
              className="inline-flex items-center px-6 py-3 border border-transparent rounded-full text-base font-medium text-white bg-sf-accent-bg hover:bg-sf-accent-hover active:scale-[0.98]"
            >
              {t('login')}
            </Link>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const accessibleProductIds = new Set([...userProducts.map(up => up.product.id), ...(expired ?? []).map(e => e.id)]);
  const availableProducts = allProducts.filter(p => !accessibleProductIds.has(p.id));
  // Subscriptions store price in recurring_price; products.price=0 for them.
  const freeProducts = availableProducts.filter(
    p => p.product_type !== 'subscription' && p.price === 0,
  );
  const paidProducts = availableProducts.filter(
    p => p.product_type === 'subscription' || p.price > 0,
  );

  const renderOwnedProductCard = (access: UserProductAccess) => {
    const { product, granted_at: grantedAt, expires_at: expiresAt, subscription } = access;
    // Subscription access window: subscription_id link is the source of truth.
    // - cancel_at_period_end: dostęp wygasa na current_period_end (final date)
    // - active/trialing recurring: auto-renews — show "Renews on …" instead
    const isActiveSub = subscription
      && (subscription.status === 'active' || subscription.status === 'trialing')
      && !!subscription.current_period_end;
    const subEndsAt = isActiveSub && subscription!.cancel_at_period_end
      ? subscription!.current_period_end
      : null;
    const subRenewsAt = isActiveSub && !subscription!.cancel_at_period_end
      ? subscription!.current_period_end
      : null;
    return (
    <div
      key={product.id}
      className="group bg-sf-raised/80 backdrop-blur-md border border-sf-success/30 rounded-2xl overflow-hidden hover:bg-sf-hover transition-all duration-300 active:scale-[0.98] relative"
    >
      <div className="relative h-40 overflow-hidden">
        {product.image_url ? (
          <ProductImage src={product.image_url} alt={product.imageAlt ?? product.name} icon={product.icon} />
        ) : (
          <div className="h-full flex items-center justify-center bg-sf-float">
            <span className="text-6xl">{product.icon || '📦'}</span>
          </div>
        )}
        {product.is_featured && (
          <div className="absolute top-3 right-3 flex items-center px-2 py-1 bg-sf-base border border-sf-warning/30 rounded-full text-xs font-medium text-sf-warning shadow-sm">
            <svg className="w-3 h-3 text-sf-warning mr-1" fill="currentColor" viewBox="0 0 20 20">
              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
            </svg>
            {t('featured')}
          </div>
        )}
      </div>

      <div className="p-6 pt-4">
        <h3 className="text-xl font-semibold text-sf-heading transition-colors group-hover:text-sf-success mb-2">
          {product.name}
        </h3>

        <p className="text-sf-body mb-4 min-h-[3rem] line-clamp-2">
          {product.description}
        </p>

        <div className="space-y-1 text-sm text-sf-body mb-4">
          {expiresAt && (
            <div className="font-medium text-sf-warning">
              {t('accessExpires', { date: formatDateTimeLocalized(expiresAt, locale) })}
            </div>
          )}
          {subEndsAt && (
            <div className="font-medium text-sf-warning">
              {t('accessExpires', { date: formatDateTimeLocalized(subEndsAt, locale) })}
            </div>
          )}
          {subRenewsAt && (
            <div className="font-medium text-sf-accent">
              {t('accessRenews', { date: formatDateTimeLocalized(subRenewsAt, locale), defaultValue: 'Renews {date}' })}
            </div>
          )}
          <div>
            {t('accessSince', { date: formatDateLocalized(grantedAt, locale) })}
          </div>
        </div>

        {!product.is_active && !product.archived_at ? <p className="text-sm text-sf-warning" role="status">{t('accessPaused')}</p> : <Link
          href={`/p/${product.slug}`}
          className="block w-full text-center font-semibold py-3 px-4 rounded-full transition-colors duration-200 active:scale-[0.98] bg-sf-success hover:bg-sf-success/90 text-sf-inverse"
        >
          {t('openProduct')}
        </Link>}
      </div>
    </div>
    );
  };

  const renderAvailableProductCard = (product: Product) => (
    <div
      key={product.id}
      className="group bg-sf-raised/80 backdrop-blur-md border border-sf-border rounded-2xl overflow-hidden hover:bg-sf-hover transition-all duration-300 active:scale-[0.98] relative"
    >
      <div className="relative h-40 overflow-hidden">
        {product.image_url ? (
          <ProductImage src={product.image_url} alt={product.imageAlt ?? product.name} icon={product.icon} />
        ) : (
          <div className="h-full flex items-center justify-center bg-sf-float">
            <span className="text-6xl">{product.icon || '📦'}</span>
          </div>
        )}
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          {product.allow_custom_price ? <span className="inline-flex items-center px-2 py-1 bg-sf-base border border-sf-border rounded-full text-xs font-medium">{tv('payWhatYouWant')}</span> : product.price > 0 ? (
            <div className="flex items-center px-2 py-1 bg-sf-base border border-sf-border-accent rounded-full shadow-sm">
              <svg className="w-3 h-3 text-sf-accent mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
              </svg>
              <span className="text-xs font-medium text-sf-accent">{t('premium')}</span>
            </div>
          ) : (
            <span className="inline-flex items-center px-2 py-1 bg-sf-base border border-sf-success/30 rounded-full text-xs font-medium text-sf-success shadow-sm">
              {t('free')}
            </span>
          )}
        </div>
        {product.is_featured && (
          <div className="absolute top-3 right-3 flex items-center px-2 py-1 bg-sf-base border border-sf-warning/30 rounded-full text-xs font-medium text-sf-warning shadow-sm">
            <svg className="w-3 h-3 text-sf-warning mr-1" fill="currentColor" viewBox="0 0 20 20">
              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
            </svg>
            {t('featured')}
          </div>
        )}
      </div>

      <div className="p-6 pt-4">
        <h3 className="text-xl font-semibold text-sf-heading transition-colors group-hover:text-sf-accent mb-2">
          {product.name}
        </h3>

        <p className="text-sf-body mb-4 min-h-[3rem] line-clamp-2">
          {product.description}
        </p>

        <div className="text-2xl font-bold text-sf-accent mb-4">
          {product.allow_custom_price ? tp('pwywFromLabel', { amount: formatPriceLocalized(product.custom_price_min ?? minimumChargeAmount(product.currency), product.currency, locale) }) : formatPriceLocalized(product.price, product.currency, locale, t('naLabel'), t('invalidPrice'))}
        </div>

        <Link
          href={`/p/${product.slug}`}
          className="block w-full text-center font-semibold py-3 px-4 rounded-full transition-colors duration-200 active:scale-[0.98] bg-sf-accent-bg hover:bg-sf-accent-hover text-white"
        >
          {t('viewDetails')}
        </Link>
      </div>
    </div>
  );

  return (
    <DashboardLayout user={user ? {
      email: user.email || '',
      id: user.id || ''
    } : null}>
      <div className="min-h-screen bg-sf-deep text-sf-heading -mx-4 -my-6 px-4 py-6">
        {/* Header */}
        <header className="relative pt-10 pb-8 text-center">
          <h1 className="text-3xl md:text-4xl font-bold text-sf-heading mb-3">
            <span className="text-sf-accent">
              {t('title')}
            </span>
          </h1>
          <p className="text-lg text-sf-body max-w-2xl mx-auto">
            {t('subtitle')}
          </p>
        </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
        {/* My Products Section */}
        {userProducts.length > 0 && (
          <section className="mb-16">
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-sf-heading">
                {t('yourProducts')}
                <span className="ml-2 text-base font-normal text-sf-muted">({userProducts.length})</span>
              </h2>
              <p className="text-sf-body mt-1">{t('yourProductsDescription')}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {userProducts.map((userProduct) => renderOwnedProductCard(userProduct))}
            </div>
          </section>
        )}

        {!expired && <p role="alert" className="mb-6 text-sf-warning">{renewal('read_error')}</p>}
        {!!expired?.length && <section className="mb-16">
          <h2 className="mb-6 text-2xl font-bold">{renewal('expired')}</h2>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {expired.map(entry => <article key={entry.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-sf-border bg-sf-raised p-5">
              <h3 className="text-lg font-bold leading-tight wrap-anywhere">{entry.name}</h3>
              <ExpiredAccess entry={entry} />
            </article>)}
          </div>
        </section>}

        {/* Available Products Section */}
        {(freeProducts.length > 0 || paidProducts.length > 0) && (
          <section>
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-sf-heading">
                {t('exploreMore')}
                <span className="ml-2 text-base font-normal text-sf-muted">({availableProducts.length})</span>
              </h2>
              <p className="text-sf-body mt-1">{t('exploreMoreDescription')}</p>
            </div>

            {freeProducts.length > 0 && (
              <div className="mb-10">
                <h3 className="text-lg font-semibold text-sf-success mb-4">{t('freeResources')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {freeProducts.map((product) => renderAvailableProductCard(product))}
                </div>
              </div>
            )}

            {paidProducts.length > 0 && (
              <div>
                <h3 className="text-lg font-semibold text-sf-accent mb-4">{t('premiumSolutions')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {paidProducts.map((product) => renderAvailableProductCard(product))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Empty State */}
        {userProducts.length === 0 && expired?.length === 0 && availableProducts.length === 0 && (
          <div className="text-center py-20">
            <div className="text-6xl mb-8">📦</div>
            <h3 className="text-3xl font-bold text-sf-heading mb-4">{t('noProductsAvailable')}</h3>
            <p className="text-xl text-sf-body max-w-md mx-auto">
              {t('noProductsMessage')}
            </p>
          </div>
        )}
      </div>
    </div>
    </DashboardLayout>
  );
}
