'use client';
/** License action for the product and customer of this transaction. Data: getPaymentDetailSections. */
import { useTranslations } from 'next-intl';
import type { ActionResponse } from '@/lib/actions/admin-auth';
import type { PaymentLicenseDetail } from '@/lib/actions/payment-details';

export default function PaymentLicenseLink({ result }: { result: ActionResponse<PaymentLicenseDetail | null> | null }) {
  const t = useTranslations('admin.payments.transactions');
  if (!result) return null;
  if (!result.success) return <p role="status">{t('licenseError')}</p>;
  const d = result.data;
  if (!d) return null;
  const query = d.licenseId ? new URLSearchParams({ license: d.licenseId }) : new URLSearchParams({ email: d.email, product: d.productId });
  const label = !d.licenseId ? 'issueLicense' : d.revoked === 'dispute' ? 'licenseRevokedDispute' : d.revoked ? 'licenseRevoked' : 'licenseIssued';
  return <a href={`/dashboard/licenses?${query}`} className={`text-sm font-medium underline ${d.revoked ? 'text-sf-danger' : 'text-sf-accent hover:text-sf-accent-hover'}`}>{t(label)}</a>;
}
