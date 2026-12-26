import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ failDisputes: false, allowed: true, tx: {} as unknown, licenses: [] as unknown[], reads: [] as string[] }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => m.allowed ? fn({ dataClient: { from(table: string) {
 if (table === 'payment_disputes') return { select: () => ({ eq: () => ({ order: async () => {
   if (m.failDisputes) throw new Error('Read failed');
   return { data: [{ status: 'lost', amount: 1234, currency: 'PLN', stripe_dispute_id: 'private' }] };
 } }) }) };
 m.reads.push(table); const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: table === 'payment_transactions' ? m.tx : m.licenses[0] ?? null, error: null }) }; return q;
} } }) : { success: false } }));
import { getPaymentDetailSections } from '@/lib/actions/payment-details';
/** The license section of the dialog's single request; the request's own refusal when it fails. */
const getPaymentLicenseDetails = async (transactionId: string) => { const r = await getPaymentDetailSections(transactionId); return r.success ? r.data!.license : r; };
const id = '00000000-0000-4000-8000-000000000001';
beforeEach(() => { m.failDisputes = false; m.allowed = true; m.reads = []; m.licenses = []; m.tx = { product_id: id, customer_email: 'buyer@example.com', product: { issue_license_on_purchase: true } }; });
it('offers issuance only for an enabled product with an email', async () => { expect((await getPaymentLicenseDetails(id)).data).toMatchObject({ licenseId: null, productId: id, email: 'buyer@example.com' }); });
it('links to an existing license for the product instead of issuing again', async () => { m.licenses = [{ id: 'license' }]; expect((await getPaymentLicenseDetails(id)).data?.licenseId).toBe('license'); });
it('hides issuance for products without licenses', async () => { m.tx = { product: { issue_license_on_purchase: false } }; expect((await getPaymentLicenseDetails(id)).data).toBeNull(); expect(m.reads).not.toContain('issued_licenses'); });
it('requires admin', async () => { m.allowed = false; expect((await getPaymentLicenseDetails(id)).success).toBe(false); expect(m.reads).toEqual([]); });
it('says whether the latest license was revoked, and by a dispute', async () => {
  m.licenses = [{ id: 'license', revoked_at: '2026-12-13T10:00:00Z', revoked_by_dispute_id: 'dp_1' }];
  expect((await getPaymentLicenseDetails(id)).data).toMatchObject({ licenseId: 'license', revoked: 'dispute' });
  m.licenses = [{ id: 'license', revoked_at: '2026-12-13T10:00:00Z', revoked_by_dispute_id: null }];
  expect((await getPaymentLicenseDetails(id)).data).toMatchObject({ revoked: 'other' });
  m.licenses = [{ id: 'license', revoked_at: null, revoked_by_dispute_id: null }];
  expect((await getPaymentLicenseDetails(id)).data).toMatchObject({ revoked: null });
});

it('isolates a rejected dispute read from license details', async () => {
  m.failDisputes = true;
  const result = await getPaymentDetailSections(crypto.randomUUID());
  expect(result.data?.license.success).toBe(true);
  expect(result.data?.disputes.success).toBe(false);
});

it('returns only dispute display fields', async () => {
  const result = await getPaymentDetailSections(crypto.randomUUID());
  expect(result.data?.disputes.data).toEqual([{ status: 'lost', amount: 1234, currency: 'PLN' }]);
});
