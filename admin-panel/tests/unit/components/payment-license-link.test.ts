// @vitest-environment happy-dom
/** The order's license link names a revoked license as revoked, so the seller does not take it as usable (PL/EN).
 * @see src/components/admin/PaymentLicenseLink.tsx
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import PaymentLicenseLink from '@/components/admin/PaymentLicenseLink';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { PaymentLicenseDetail } from '@/lib/actions/payment-details';

afterEach(cleanup);
const detail = (revoked: PaymentLicenseDetail['revoked']): PaymentLicenseDetail => ({ email: 'jan@example.com', productId: 'prod-1', licenseId: 'lic-1', revoked });
const show = (locale: 'pl' | 'en', data: PaymentLicenseDetail) => {
  render(createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en }, createElement(PaymentLicenseLink, { result: { success: true, data } })));
  return (locale === 'pl' ? pl : en).admin.payments.transactions;
};

it.each(['pl', 'en'] as const)('names a license suspended by a dispute in %s', locale => {
  const t = show(locale, detail('dispute'));
  expect(screen.getByRole('link', { name: t.licenseRevokedDispute }).getAttribute('href')).toBe('/dashboard/licenses?license=lic-1');
  expect(screen.queryByRole('link', { name: t.licenseIssued })).toBeNull();
});

it.each(['pl', 'en'] as const)('names a revoked license in %s', locale => {
  const t = show(locale, detail('other'));
  expect(t.licenseRevoked).toBeTruthy();
  expect(screen.getByRole('link', { name: t.licenseRevoked })).toBeTruthy();
});

it('keeps "License issued" for a license in force', () => {
  const t = show('en', detail(null));
  expect(screen.getByRole('link', { name: t.licenseIssued })).toBeTruthy();
});
