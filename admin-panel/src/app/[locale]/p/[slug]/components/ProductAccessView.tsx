'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import Confetti from 'react-confetti';
import EventAccess from '@/components/EventAccess';
import DigitalContentRenderer from '@/components/DigitalContentRenderer';
import FloatingToolbar from '@/components/FloatingToolbar';
import type { IssuedLicenseResponse } from '@/lib/license-keys/lookup';
import { AccessDateBanner, AccessFooter, AccessOverlays, AccessStatusBadge, BuyerExtras, InactivePreviewBanner } from './AccessParts';
import CourseView from './CourseView';
import { isSafeRedirectUrl } from '@/lib/validations/redirect';
import { fetchWithTimeout, FetchTimeoutError } from '@/lib/fetch-with-timeout';
import type { Product } from '@/types';

export interface SecureProductResponse {
  product: Product;
  userAccess: {
    access_expires_at?: string | null;
    access_duration_days?: number | null;
    access_granted_at: string;
    // Backend-computed security status
    is_expired: boolean;
    is_expiring_soon: boolean;
    days_until_expiration: number | null;
  };
  branding?: {
    shop_name: string | null;
  };
  license?: IssuedLicenseResponse | null;
  /** Component products of a bundle (empty for non-bundles). The buyer owns each
   * one independently, so the access view links to each component's product page. */
  bundleComponents?: Array<{ name: string; icon: string; slug: string }>;
}

interface ProductAccessViewProps {
  product: Product;
  userAccess?: {
    access_expires_at?: string | null;
    access_duration_days?: number | null;
    access_granted_at: string;
  } | null;
  licenseValid: boolean;
  previewMode?: boolean;
  /** Server-prefetched payload — eliminates the client-side fetch + spinner. */
  initialSecureData?: SecureProductResponse;
}

type SecureProductData = SecureProductResponse;

export default function ProductAccessView({ product, licenseValid, previewMode = false, initialSecureData }: ProductAccessViewProps) {
  const router = useRouter();
  const t = useTranslations('productView');
  const tContent = useTranslations('digitalContent');

  const paymentSuccess = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get('payment') === 'success',
    () => false,
  );
  const [countdown, setCountdown] = useState(3);
  const viewport = useSyncExternalStore(
    (notify) => {
      window.addEventListener('resize', notify, { passive: true });
      return () => window.removeEventListener('resize', notify);
    },
    () => `${window.innerWidth},${window.innerHeight}`,
    () => '0,0',
  );
  const [width, height] = viewport.split(',').map(Number);
  const dimensions = { width, height };
  const showConfetti = paymentSuccess && countdown > 0;
  const [secureData, setSecureData] = useState<SecureProductData | null>(initialSecureData ?? null);
  const [loading, setLoading] = useState(!initialSecureData);
  const [error, setError] = useState<string | null>(null);

  // Fetch secure product data from API (skipped in preview mode + when the
  // server already prefetched the payload).
  useEffect(() => {
    if (initialSecureData) return;
    const controller = new AbortController();

    const fetchSecureData = async () => {
      // Preview mode — build mock secureData directly from product prop
      if (previewMode) {
        setSecureData({
          // In preview mode the server already verified admin identity and passed
          // the full content_config — use it directly so admins see actual content.
          product: {
            ...product,
          },
          branding: { shop_name: null },
          bundleComponents: [],
          userAccess: {
            access_expires_at: null,
            access_duration_days: null,
            access_granted_at: new Date().toISOString(),
            is_expired: false,
            is_expiring_soon: false,
            days_until_expiration: null,
          },
        });
        setLoading(false);
        return;
      }

      try {
        const contentUrl = `/api/public/products/${product.slug}/content`;
        const response = await fetchWithTimeout(
          contentUrl,
          { signal: controller.signal }
        );

        if (!response.ok) {
          if (response.status === 401) {
            router.push('/login');
            return;
          }
          if (response.status === 403) {
            if (!controller.signal.aborted) {
              setError(t('accessDeniedOrExpired'));
            }
            return;
          }
          if (response.status === 429) {
            if (!controller.signal.aborted) {
              setError(t('contentBusy'));
            }
            return;
          }
          throw new Error('Failed to fetch content');
        }

        const data = await response.json();
        if (!controller.signal.aborted) {
          setSecureData(data);
        }
      } catch (err) {
        if (controller.signal.aborted) return;

        if (err instanceof FetchTimeoutError) {
          console.error('[ProductAccessView] Content fetch timed out:', err.message);
          setError(t('loadingTimeoutMessage'));
        } else {
          console.error('[ProductAccessView] Error fetching secure data:', err);
          setError(t('failedToLoadContent'));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    // Only fetch if not showing confetti (preview mode always fetches — it short-circuits internally)
    if (!showConfetti || previewMode) {
      fetchSecureData();
    }

    return () => {
      controller.abort();
    };
  }, [product, previewMode, showConfetti, t, initialSecureData, router]);

  // Handle redirect type products.
  // Note: redirect_url is admin-configured and intentionally allows cross-origin URLs
  // (e.g. external course platforms, membership sites). Protocol validation prevents
  // javascript:/data: injection if the DB value is compromised.
  useEffect(() => {
    // In preview mode, never actually redirect — admin sees redirect screen as-is
    if (previewMode) return;
    if (secureData?.product.content_delivery_type === 'redirect') {
      const redirectUrl = secureData.product.content_config?.redirect_url;
      if (redirectUrl) {
        const isRelative = redirectUrl.startsWith('/') && !redirectUrl.startsWith('//');
        const isHttp = redirectUrl.startsWith('https://') || redirectUrl.startsWith('http://');
        if (isRelative || isHttp) {
          window.location.href = redirectUrl;
        }
      }
    }
  }, [secureData, previewMode]);

  useEffect(() => {
    if (!paymentSuccess) return;
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(previous => previous - 1), 1000);
      return () => clearTimeout(timer);
    }
    const rawReturnUrl = new URLSearchParams(window.location.search).get('return_url');
    if (rawReturnUrl && isSafeRedirectUrl(rawReturnUrl)) window.location.href = rawReturnUrl;
  }, [paymentSuccess, countdown]);

  // Show success animation
  if (showConfetti) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-sf-deep overflow-hidden relative">
        <Confetti
          width={dimensions.width}
          height={dimensions.height}
          recycle={false}
          numberOfPieces={800}
          gravity={0.25}
          initialVelocityX={{ min: -10, max: 10 }}
          initialVelocityY={{ min: -20, max: 5 }}
        />
        <div className="max-w-4xl mx-auto p-8 bg-sf-raised/80 backdrop-blur-md border border-sf-border rounded-2xl shadow-[var(--sf-shadow-accent)] z-10 text-center">
          <div className="text-5xl mb-4">🎉</div>
          <h2 className="text-3xl font-bold text-sf-heading mb-2">{t('accessGranted')}</h2>
          <p className="text-sf-body mb-6">{t('accessGrantedMessage', { productName: product.name })}</p>
          <div className="text-6xl font-bold text-sf-heading tabular-nums">{countdown}</div>
          <p className="text-sf-muted mt-2">{t('loadingContent')}</p>
        </div>
      </div>
    );
  }

  // Show loading state while fetching content
  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-sf-deep">
        <div className="text-sf-heading">{t('loadingSecureContent')}</div>
      </div>
    );
  }

  const courseError = secureData?.product.content_delivery_type === 'content' && !!secureData.product.content_config?.course_error;

  // Show error state
  if (error || courseError) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-sf-deep">
        <div className="text-center">
          <div className="text-4xl mb-4">🔒</div>
          <h2 className="text-xl font-semibold text-sf-heading mb-2">{t('accessError')}</h2>
          <p className="text-sf-muted text-sm mb-4">{error ?? t('courseBroken')}</p>
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center px-4 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-medium rounded-full transition-colors active:scale-[0.98]"
          >
            {t('refreshPage')}
          </button>
        </div>
      </div>
    );
  }

  // Show no content state
  if (!secureData) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-sf-deep">
        <div className="text-sf-heading">{t('noContentAvailable')}</div>
      </div>
    );
  }

  const { product: secureProduct, userAccess: secureUserAccess } = secureData;

  // Show loading state for redirect products
  if (secureProduct.content_delivery_type === 'redirect') {
    const redirectUrl = secureProduct.content_config?.redirect_url;
    return (
      <>
        <div className="flex justify-center items-center min-h-screen bg-sf-deep overflow-hidden relative font-sans">
          <div
            className="absolute inset-0 z-0 bg-[radial-gradient(circle_at_20%_20%,var(--sf-accent-glow)_0%,transparent_40%),radial-gradient(circle_at_80%_70%,var(--sf-accent-glow)_0%,transparent_40%)]"
            style={{
              animation: 'aurora 20s infinite linear',
            }}
          />

          <style jsx>{`
            @keyframes aurora {
              0% { background-position: 0% 50%; }
              50% { background-position: 100% 50%; }
              100% { background-position: 0% 50%; }
            }
          `}</style>

          <div className="max-w-md mx-auto p-8 bg-sf-raised/80 backdrop-blur-md border border-sf-border rounded-2xl shadow-[var(--sf-shadow-accent)] z-10 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-sf-accent mx-auto mb-4"></div>
            <h2 className="text-xl font-semibold text-sf-heading mb-2">{t('redirectingTitle')}</h2>
            <p className="text-sf-muted text-sm mb-4">{t('redirectingMessage')}</p>
            {redirectUrl && (redirectUrl.startsWith('https://') || redirectUrl.startsWith('http://') || (redirectUrl.startsWith('/') && !redirectUrl.startsWith('//'))) && (
              <a
                href={redirectUrl}
                className="inline-flex items-center px-4 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-medium rounded-full transition-colors active:scale-[0.98]"
              >
                <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
                {t('goToContent')}
              </a>
            )}
          </div>
        </div>
        {previewMode && (
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sf-raised/90 backdrop-blur-sm border border-sf-border shadow text-xs text-sf-body select-none pointer-events-none">
            <span className="w-1.5 h-1.5 rounded-full bg-orange-400 shrink-0" />
            Tryb podglądu
          </div>
        )}
      </>
    );
  }

  if (secureProduct.content_delivery_type === 'content' && secureProduct.content_config.sections) {
    return <CourseView data={secureData} licenseValid={licenseValid} previewMode={previewMode} />;
  }

  const contentItems = secureProduct.content_config.content_items?.filter(i => i.is_active) ?? [];

  return (
    <div className="min-h-screen bg-sf-deep font-sans">

      {/* Admin preview: inactive product warning banner */}
      {previewMode && !secureProduct.is_active && <InactivePreviewBanner />}

      {/* Sticky mini-header */}
      <header className="sticky top-0 z-20 bg-sf-base/90 backdrop-blur-md border-b border-sf-border">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-lg leading-none shrink-0">{secureProduct.icon}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <AccessStatusBadge expired={secureUserAccess.is_expired} />
            <FloatingToolbar mode="inline" />
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-10 pb-24">

        {/* Hero — icon + title + description */}
        <div className="mb-10">
          <div className="text-5xl mb-4 leading-none">{secureProduct.icon}</div>
          <h1 className="text-2xl sm:text-3xl font-bold text-sf-heading tracking-tight mb-3">
            {secureProduct.name}
          </h1>
          {secureProduct.description && (
            <p className="text-sf-body text-base leading-relaxed">{secureProduct.description}</p>
          )}

          {/* Status banners */}
          {(secureUserAccess.access_expires_at || !secureProduct.is_active) && (
            <div className="flex flex-col gap-2 mt-5">
              <AccessDateBanner userAccess={secureUserAccess} />
            </div>
          )}
        </div>

        <BuyerExtras data={secureData} />

        {/* Content section label */}
        {contentItems.length > 0 && (
          <div className="flex items-center gap-3 mb-6">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-sf-body">
              {tContent('sectionTitle')}
            </h2>
            <span className="ml-auto inline-flex items-center justify-center w-5 h-5 rounded-full bg-sf-raised border border-sf-border text-xs font-semibold text-sf-body">
              {contentItems.length}
            </span>
          </div>
        )}

        <EventAccess productId={secureProduct.id} />
        {/* Digital content */}
        <DigitalContentRenderer
          contentItems={secureProduct.content_config.content_items || []}
          productName={secureProduct.name}
        />

        {/* Footer */}
        <AccessFooter data={secureData} />
      </main>

      <AccessOverlays licenseValid={licenseValid} previewMode={previewMode} />
    </div>
  );
}
