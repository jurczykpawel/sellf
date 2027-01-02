'use client';

/** Parts of the buyer's product screen that the plain list and the course share. */
import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import SellfBranding from '@/components/SellfBranding';
import { isLicenseExpired } from '@/lib/license-keys/renewal';
import BuyerLicenseKey from './BuyerLicenseKey';
import type { SecureProductResponse } from './ProductAccessView';

export function InactivePreviewBanner() {
  const t = useTranslations('productView');
  return (
    <div className="bg-sf-danger-soft border-b border-sf-danger/30 px-4 py-3">
      <div className="max-w-2xl mx-auto flex items-center gap-3 text-sm text-sf-danger">
        <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
        <div>
          <span className="font-semibold">{t('inactivePreviewTitle')}</span>
          {' '}{t('inactivePreviewDesc')}
        </div>
      </div>
    </div>
  );
}

export function AccessStatusBadge({ expired }: { expired: boolean }) {
  const t = useTranslations('productView');
  return expired ? (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-sf-danger-soft border border-sf-danger/30 text-sf-danger">
      <svg className="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
      {t('accessExpiredStatusLabel')}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-sf-success-soft border border-sf-success/30 text-sf-success">
      <svg className="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
      {t('accessGrantedStatus')}
    </span>
  );
}

export function AccessDateBanner({ userAccess }: { userAccess: SecureProductResponse['userAccess'] }) {
  const t = useTranslations('productView');
  const locale = useLocale();
  if (!userAccess.access_expires_at) return null;
  const date = new Date(userAccess.access_expires_at).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  return (
    <div className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium w-fit border ${
      userAccess.is_expired
        ? 'bg-sf-danger-soft border-sf-danger/30 text-sf-danger'
        : userAccess.is_expiring_soon
          ? 'bg-sf-warning-soft border-sf-warning/30 text-sf-warning'
          : 'bg-sf-accent-soft border-sf-accent/30 text-sf-accent'
    }`}>
      <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
      {userAccess.is_expired ? t('accessExpiredStatus', { date }) : t('accessExpiresStatus', { date })}
    </div>
  );
}

/** License key, tip-jar support and the components of a bundle. */
export function BuyerExtras({ data }: { data: SecureProductResponse }) {
  const t = useTranslations('productView');
  const locale = useLocale();
  const { product, license, bundleComponents } = data;
  const licenseExpired = license?.status !== 'revoked' && isLicenseExpired(license?.expiresAt);

  return (
    <>
      {/* License key */}
      {license && (
        <div className="mb-8">
          <BuyerLicenseKey license={license} />
          {licenseExpired && (
            <div className="mt-4 rounded-lg border border-sf-warning/30 bg-sf-warning-soft p-3">
              <p className="text-sm font-semibold text-sf-warning">{t('licenseExpiredTitle')}</p>
              <p className="mt-1 text-sm text-sf-body">{t('licenseExpiredMessage')}</p>
              <Link
                href={`/${locale}/checkout/${product.slug}?repurchase=1`}
                className="mt-3 inline-flex items-center justify-center rounded-lg bg-sf-accent-bg px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sf-accent-hover active:scale-[0.98]"
              >
                {t('renewLicense')}
              </Link>
            </div>
          )}
        </div>
      )}

      {product.checkout_template === 'tip-jar' && (
        <div className="mb-8 rounded-xl border border-sf-accent/30 bg-sf-accent-soft p-4">
          <p className="text-sm font-semibold text-sf-accent">{t('supportAgainTitle')}</p>
          <p className="mt-1 text-sm text-sf-body">{t('supportAgainMessage')}</p>
          <Link
            href={`/${locale}/checkout/${product.slug}?repurchase=1`}
            className="mt-3 inline-flex items-center justify-center rounded-lg bg-sf-accent-bg px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sf-accent-hover active:scale-[0.98]"
          >
            {t('supportAgain')}
          </Link>
        </div>
      )}

      {/* Bundle components — the buyer owns each one; link to each product page. */}
      {bundleComponents && bundleComponents.length > 0 && (
        <section className="mb-8 rounded-xl border border-sf-border bg-sf-raised p-4" data-testid="bundle-includes">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-sf-body mb-3">
            {t('bundle.includesHeading')}
          </h3>
          <ul className="divide-y divide-sf-border">
            {bundleComponents.map((component) => (
              <li key={component.slug}>
                <Link
                  href={`/${locale}/p/${component.slug}`}
                  className="flex items-center gap-3 py-2.5 text-sf-heading transition-colors hover:text-sf-accent"
                >
                  <span className="text-xl leading-none shrink-0" aria-hidden="true">{component.icon}</span>
                  <span className="font-medium truncate">{component.name}</span>
                  <svg className="w-4 h-4 ml-auto shrink-0 text-sf-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function AccessFooter({ data }: { data: SecureProductResponse }) {
  const t = useTranslations('productView');
  const locale = useLocale();
  const todayLabel = useSyncExternalStore(
    () => () => {},
    () => new Date().toLocaleDateString(locale),
    () => null,
  );
  const shopName = data.branding?.shop_name ?? null;
  return (
    <div className="mt-16 text-center text-xs text-sf-body">
      {todayLabel ? (shopName ? `${shopName} • ${todayLabel}` : todayLabel) : shopName ?? ''}
      {!data.product.is_active && (
        <div className="mt-1 text-sf-warning">{t('notAvailableToNew')}</div>
      )}
    </div>
  );
}

/** Branding without a license and the preview marker. */
export function AccessOverlays({ licenseValid, previewMode }: { licenseValid: boolean; previewMode: boolean }) {
  return (
    <>
      {!licenseValid && <SellfBranding variant="product" />}

      {/* Discrete preview mode indicator */}
      {previewMode && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-sf-raised/90 backdrop-blur border border-sf-border shadow-md text-xs text-sf-muted pointer-events-none select-none">
          <span className="w-1.5 h-1.5 rounded-full bg-sf-warning shrink-0" />
          Tryb podglądu
        </div>
      )}
    </>
  );
}
