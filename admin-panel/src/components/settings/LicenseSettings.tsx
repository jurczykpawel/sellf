'use client';

import { useState, useEffect } from 'react';
import { getIntegrationsConfig, updateIntegrationsConfig } from '@/lib/actions/integrations';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { EnvLicenseStatus } from '@/lib/license/env-status';
import { parseLicenseClaimsForDisplay } from '@/lib/license/license-claims-display';

export default function LicenseSettings() {
 const t = useTranslations('settings.license');
 const [loading, setLoading] = useState(true);
 const [saving, setSaving] = useState(false);
 const [license, setLicense] = useState('');
 const [envLicenseStatus, setEnvLicenseStatus] = useState<EnvLicenseStatus | null>(null);
 const [dbLicenseStatus, setDbLicenseStatus] = useState<EnvLicenseStatus | null>(null);

 useEffect(() => {
 let cancelled = false;
 async function loadLicense() {
 try {
 const result = await getIntegrationsConfig();
 if (cancelled) return;
 const data = result?.success ? result.data as Record<string, unknown> : null;
 if (data?.sellf_license) {
 setLicense(data.sellf_license as string);
 }
 setEnvLicenseStatus((data?.sellf_license_env_status as EnvLicenseStatus | undefined) ?? null);
 setDbLicenseStatus((data?.sellf_license_status as EnvLicenseStatus | undefined) ?? null);
 } catch (error) {
 if (!cancelled) console.error('Failed to load license:', error);
 } finally {
 if (!cancelled) setLoading(false);
 }
 }
 loadLicense();
 return () => { cancelled = true; };
 }, []);

 const [validationError, setValidationError] = useState<string | null>(null);

 const handleSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 setSaving(true);
 setValidationError(null);

 try {
 const result = await updateIntegrationsConfig({ sellf_license: license || null }) as { success: boolean; error?: string; licenseError?: 'invalid' | 'revoked'; details?: Record<string, string[]> };

 if (!result.success || result.error) {
 // Extract specific error message for license
 const licenseError = result.licenseError
  ? t(result.licenseError === 'revoked' ? 'errorRevoked' : 'errorInvalid')
  : result.details?.sellf_license?.[0];
 if (licenseError) {
 setValidationError(licenseError);
 toast.error(licenseError);
 } else {
 toast.error(result.error || 'Unknown error');
 }
 } else {
 setValidationError(null);
 toast.success(t('saveSuccess'));
 }
 } catch (error) {
 console.error('Error saving license:', error);
 toast.error(t('saveError'));
 } finally {
 setSaving(false);
 }
 };

 const licenseParts = license.split('.');
 const hasTokenShape = licenseParts.length === 2 && licenseParts.every((part) => /^[A-Za-z0-9_-]+$/.test(part));

 if (loading) {
 return (
 <div className="bg-sf-base border-2 border-sf-border-medium p-6">
 <div className="animate-pulse space-y-4">
 <div className="h-4 bg-sf-raised w-1/4"></div>
 <div className="h-10 bg-sf-raised"></div>
 </div>
 </div>
 );
 }

 return (
 <div className="bg-sf-base border-2 border-sf-border-medium overflow-hidden">
 <div className="bg-sf-accent-soft px-6 py-4 border-b border-sf-border-accent">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 bg-sf-accent-bg flex items-center justify-center">
 <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
 </svg>
 </div>
 <div>
 <h2 className="text-lg font-semibold text-sf-heading">
 {t('title')}
 </h2>
 <p className="text-sm text-sf-accent">
 {t('subtitle')}
 </p>
 </div>
 </div>
 </div>

 <form onSubmit={handleSubmit} className="p-6 space-y-6">
 <div>
 <label htmlFor="license-key" className="block text-sm font-medium text-sf-body mb-2">
 {t('licenseKey')}
 </label>
 <input
 id="license-key"
 type="text"
 placeholder={t('keyPlaceholder')}
 value={license}
 onChange={(e) => setLicense(e.target.value)}
 className="w-full border-2 border-sf-border-medium px-4 py-3 bg-sf-input focus:ring-2 focus:ring-sf-accent outline-none font-mono text-sm"
 />
 <p className="mt-2 text-xs text-sf-muted">
 {t('formatHint')}
 </p>
 {!license && envLicenseStatus?.configured && (
 <EnvLicenseStatusCard status={envLicenseStatus} t={t} />
 )}
 {validationError && (
 <p className="mt-2 text-sm text-sf-danger flex items-center gap-1">
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 {validationError}
 </p>
 )}
 </div>

 {license && (
 <div className="p-4 bg-sf-deep border-2 border-sf-border-medium">
 <h4 className="text-sm font-medium text-sf-body mb-3">
 {t('licenseDetails')}
 </h4>
 {hasTokenShape ? (
 <LicenseDetailCard status={dbLicenseStatus} token={license} t={t} />
 ) : (
 <p className="text-sm text-sf-danger">{t('invalidFormat')}</p>
 )}
 </div>
 )}

 <div className="flex justify-end gap-3 pt-4 border-t border-sf-border">
 <button
 type="submit"
 disabled={saving}
 className="px-6 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-all"
 >
 {saving ? t('saving') : t('saveLicense')}
 </button>
 </div>
 </form>

 <div className="px-6 pb-6">
 <div className="bg-sf-deep p-4 text-sm text-sf-body">
 <h4 className="font-medium text-sf-heading mb-2">{t('howItWorks')}</h4>
 <ul className="space-y-1 list-disc list-inside">
 <li>{t('howItWorks1')}</li>
 <li>{t('howItWorks2')}</li>
 <li>{t('howItWorks3')}</li>
 <li>
 {t('howItWorks4')}{' '}
 <a
 href="https://demo.sellf.app"
 target="_blank"
 rel="noopener noreferrer"
 className="text-sf-accent underline hover:no-underline"
 >
 demo.sellf.app
 </a>
 </li>
 </ul>
 </div>
 </div>
 </div>
 );
}

type LicenseTranslator = (key: string, values?: Record<string, string | number>) => string;

function formatExpiry(expiry: string | null, t: LicenseTranslator): string {
 if (!expiry) return t('never');
 if (expiry === 'UNLIMITED') return t('never');
 if (/^\d{8}$/.test(expiry)) {
 return `${expiry.slice(0, 4)}-${expiry.slice(4, 6)}-${expiry.slice(6, 8)}`;
 }
 return expiry;
}

function EnvLicenseStatusCard({ status, t }: { status: EnvLicenseStatus; t: LicenseTranslator }) {
 const TIER_LABELS: Record<string, string> = { registered: 'Registered Free', pro: 'Pro', business: 'Business' };

 const reasonKeyMap: Record<EnvLicenseStatus['reason'], string> = {
 valid: 'envValidDescription',
 expired: 'envInvalidExpired',
 domain_mismatch: 'envInvalidDomain',
 invalid_signature: 'envInvalidSignature',
 invalid_format: 'envInvalidFormat',
 invalid_product: 'envInvalidFormat',
 invalid_tier: 'envInvalidFormat',
 keys_unavailable: 'envInvalidSignature',
 revoked: 'envInvalidRevoked',
 no_platform_domain: 'envNoPlatformDomain',
 not_configured: 'envConfiguredDescription',
 };
 const descriptionKey = reasonKeyMap[status.reason];

 const tone = status.valid
 ? { border: 'border-sf-success', bg: 'bg-sf-success-soft', text: 'text-sf-success' }
 : { border: 'border-sf-danger', bg: 'bg-sf-danger-soft', text: 'text-sf-danger' };

 const title = status.valid ? t('envValidTitle') : t('envInvalidTitle');

 return (
 <div className={`mt-3 border ${tone.border} ${tone.bg} p-3 text-sm ${tone.text}`}>
 <p className="font-medium">{title}</p>
 <p className="mt-1 text-xs">
 {t(descriptionKey, {
 domain: status.domain ?? '—',
 platformDomain: status.platformDomain ?? '—',
 expiry: formatExpiry(status.expiry, t),
 tier: status.tier ? (TIER_LABELS[status.tier] ?? status.tier) : '—',
 })}
 </p>
 </div>
 );
}

const DETAIL_TIER_LABELS: Record<string, string> = { registered: 'Registered Free', pro: 'Pro', business: 'Business' };

const DETAIL_REASON_KEY: Record<EnvLicenseStatus['reason'], string | null> = {
 valid: null,
 expired: 'reasonExpired',
 domain_mismatch: 'reasonDomainMismatch',
 invalid_signature: 'reasonSignature',
 invalid_format: 'reasonFormat',
 invalid_product: 'reasonProduct',
 invalid_tier: 'reasonTier',
 keys_unavailable: 'reasonKeys',
 revoked: 'reasonRevoked',
 no_platform_domain: 'reasonNoPlatformDomain',
 not_configured: null,
};

function fmtIsoDay(iso: string | null, t: LicenseTranslator): string {
 if (!iso) return t('never');
 return iso.slice(0, 10);
}

function DetailRow({ label, value }: { label: string; value: string }) {
 return (
 <div className="flex justify-between items-center gap-4">
 <span className="text-sf-muted">{label}:</span>
 <span className="font-mono text-sf-body text-xs text-right break-all">{value}</span>
 </div>
 );
}

function LicenseDetailCard({ status, token, t }: { status: EnvLicenseStatus | null; token: string; t: LicenseTranslator }) {
 const claims = parseLicenseClaimsForDisplay(token);
 const valid = status?.valid ?? false;
 const tone = valid
 ? { border: 'border-sf-success', bg: 'bg-sf-success-soft', text: 'text-sf-success' }
 : { border: 'border-sf-danger', bg: 'bg-sf-danger-soft', text: 'text-sf-danger' };
 const reasonKey = status ? DETAIL_REASON_KEY[status.reason] : null;
 const tierVal = status?.tier ?? claims?.tier ?? null;
 const tierLabel = tierVal ? (DETAIL_TIER_LABELS[tierVal] ?? tierVal) : '—';
 const domainVal = status?.domain ?? claims?.domain ?? '—';
 const platformDomainVal = status?.platformDomain ?? '—';
 const expiryVal = status ? fmtIsoDay(status.expiry, t) : t('never');

 return (
 <div className="space-y-3">
 <div className={`border ${tone.border} ${tone.bg} p-3 text-sm ${tone.text}`}>
 <p className="font-medium">{valid ? t('statusValidTitle') : t('statusInvalidTitle')}</p>
 {reasonKey && (
 <p className="mt-1 text-xs">
 {t(reasonKey, { domain: domainVal, platformDomain: platformDomainVal, expiry: expiryVal })}
 </p>
 )}
 </div>
 <div className="space-y-2 text-sm">
 <DetailRow label={t('tier')} value={tierLabel} />
 <DetailRow label={t('product')} value={claims?.product ?? '—'} />
 <DetailRow label={t('domain')} value={domainVal} />
 <DetailRow label={t('platformDomain')} value={platformDomainVal} />
 <DetailRow label={t('expires')} value={expiryVal} />
 </div>
 </div>
 );
}
