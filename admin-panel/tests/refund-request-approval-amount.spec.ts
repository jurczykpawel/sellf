/**
 * Approving a refund request: the seller sees and may change the amount for Stripe orders as for bank
 * transfers, and a list that went stale (another refund in the meantime) is re-read instead of failing.
 * @see src/app/[locale]/dashboard/refund-requests/page.tsx
 * @see src/app/api/v1/refund-requests/[id]/route.ts
 */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { openRefundRequestsForProduct } from './helpers/refund-requests';
import pl from '@/messages/pl.json';

async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<NonNullable<T>> { if (error) throw error; return data!; }

const tag = randomUUID().slice(0, 8);
let productId: string;
const transactions: string[] = [];

async function order(provider: 'stripe' | 'bank_transfer', requested: number): Promise<{ id: string; email: string; requestId: string }> {
  const email = `refund-amount-${tag}-${transactions.length}@example.com`;
  const tx = await checked(await db.from('payment_transactions').insert({
    product_id: productId, customer_email: email, amount: 5000, currency: 'PLN', status: 'completed', payment_provider: provider,
    ...(provider === 'stripe' ? { session_id: `cs_w393a_${tag}_${transactions.length}`, stripe_payment_intent_id: `pi_w393a_${tag}_${transactions.length}` } : {}),
    pricing_snapshot_version: 1,
  }).select('id').single());
  transactions.push(tx.id);
  const request = await checked(await db.from('refund_requests').insert({
    transaction_id: tx.id, product_id: productId, customer_email: email, requested_amount: requested, currency: 'PLN', status: 'pending',
  }).select('id').single());
  return { id: tx.id, email, requestId: request.id };
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  productId = (await checked(await db.from('products').insert({ name: `Refund amount ${tag}`, slug: `refund-amount-${tag}`, price: 50, currency: 'PLN', is_active: true }).select('id').single())).id;
});
test.afterAll(async () => {
  await db.from('refund_requests').delete().in('transaction_id', transactions);
  await db.from('transfer_refunds').delete().in('transaction_id', transactions);
  await db.from('payment_transactions').delete().in('id', transactions);
  await db.from('products').delete().eq('id', productId);
});

test('a Stripe refund request is approved with the amount the seller enters @J34', async ({ page }) => {
  const { email, requestId } = await order('stripe', 1500);
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  let sent: unknown = null;
  // The refund itself goes to Stripe; this test checks what the panel sends.
  await page.route(`**/api/v1/refund-requests/${requestId}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { id: requestId, status: 'approved' } }) });
  });
  await openRefundRequestsForProduct(page, productId);
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: pl.refundRequests.approve, exact: true }).click();

  const field = page.getByLabel(pl.refundRequests.refundAmountLabel.replace('{currency}', 'PLN'));
  await expect(field).toHaveAttribute('placeholder', '15');
  await field.fill('20');
  await expect(page.getByText(/Kupujący dostanie przez Stripe zwrot 20,00\s*zł/)).toBeVisible();
  await page.getByRole('button', { name: pl.refundRequests.confirmApprove }).click();
  await expect.poll(() => sent).toMatchObject({ action: 'approve', amount: 2000 });
});

test('a stale refundable amount is re-read and shown instead of an unexplained error @J34', async ({ page }) => {
  const { id, email, requestId } = await order('bank_transfer', 5000);
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await openRefundRequestsForProduct(page, productId);
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: pl.refundRequests.approve, exact: true }).click();
  await expect(page.getByText(/^Kwota 50,00\s*zł została odesłana kupującemu przelewem$/)).toBeVisible();

  // Another refund of 30 is recorded while the dialog is open: 20 is left.
  await checked(await db.from('payment_transactions').update({ status: 'partially_refunded', refunded_amount: 3000 }).eq('id', id).select('id'));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: pl.refundRequests.confirmApproveTransfer }).click();

  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(/20,00\s*zł/);
  expect((await checked(await db.from('refund_requests').select('status').eq('id', requestId).single())).status).toBe('pending');
  // The seller confirms the transfer of the amount that is left.
  await expect(page.getByText(/^Kwota 20,00\s*zł została odesłana kupującemu przelewem$/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: pl.refundRequests.confirmApproveTransfer }).click();
  await expect.poll(async () => (await checked(await db.from('payment_transactions').select('status,refunded_amount').eq('id', id).single())))
    .toEqual({ status: 'refunded', refunded_amount: 5000 });
});

test('a payment refunded in the meantime is re-read and named instead of a generic error @J34', async ({ page }) => {
  const { id, email, requestId } = await order('bank_transfer', 1000);
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await openRefundRequestsForProduct(page, productId);
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: pl.refundRequests.approve, exact: true }).click();
  // The whole order is refunded elsewhere while the dialog is open.
  await checked(await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 5000 }).eq('id', id).select('id'));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: pl.refundRequests.confirmApproveTransfer }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(pl.admin.payments.transactions.statuses.refunded);
  expect((await checked(await db.from('refund_requests').select('status').eq('id', requestId).single())).status).toBe('pending');
});

test('a request decided in the meantime is named instead of a generic error @J34', async ({ page }) => {
  const { email, requestId } = await order('bank_transfer', 1000);
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await openRefundRequestsForProduct(page, productId);
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: pl.refundRequests.approve, exact: true }).click();
  // Another admin approves the same request while this dialog is open.
  await checked(await db.from('refund_requests').update({ status: 'approved' }).eq('id', requestId).select('id'));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: pl.refundRequests.confirmApproveTransfer }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(pl.refundRequests.approved);
});

test('the API names an amount above the refundable rest @J34', async ({ page }) => {
  const { requestId } = await order('bank_transfer', 1000);
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  const response = await page.request.patch(`/api/v1/refund-requests/${requestId}`, { data: { action: 'approve', amount: 6000, bank_transfer_sent: true } });
  expect(response.status()).toBe(400);
  expect((await response.json()).error.details.reason).toEqual(['amount_exceeds_refundable']);
});
