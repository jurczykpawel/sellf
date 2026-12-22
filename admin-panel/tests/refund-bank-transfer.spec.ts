/**
 * Refund of an order paid by bank transfer: the seller sends the money back from the bank and
 * records it in Sellf (payments dialog, refund request approval).
 * @see src/lib/refunds/issue.ts
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (record_transfer_refund)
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

async function transferOrder(): Promise<{ id: string; order_number: number; customer_email: string }> {
  const tx = await checked(await db.from('payment_transactions').insert({
    product_id: productId, customer_email: `transfer-refund-${tag}-${transactions.length}@example.com`, amount: 5000, currency: 'PLN',
    status: 'completed', payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
  }).select('id,order_number,customer_email').single());
  transactions.push(tx.id);
  return { id: tx.id, order_number: tx.order_number!, customer_email: tx.customer_email };
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  productId = (await checked(await db.from('products').insert({ name: `Transfer refund ${tag}`, slug: `transfer-refund-${tag}`, price: 50, currency: 'PLN', is_active: true }).select('id').single())).id;
});
test.afterAll(async () => {
  await db.from('refund_requests').delete().in('transaction_id', transactions);
  await db.from('transfer_refunds').delete().in('transaction_id', transactions);
  await db.from('payment_transactions').delete().in('id', transactions);
  await db.from('products').delete().eq('id', productId);
});

test('seller records a refund sent by bank transfer from the payments list', async ({ page }) => {
  const order = await transferOrder();
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await page.goto(`/pl/dashboard/payments?order=${order.order_number}`);
  const details = page.getByRole('dialog', { name: 'Szczegóły transakcji' });
  await expect(details).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).not.toBeVisible();

  // The order number can also be part of another order's email or session id, so the search may list more rows.
  const row = page.getByRole('row').filter({ hasText: order.customer_email });
  await row.getByRole('button', { name: pl.admin.payments.transactions.refund, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: pl.admin.payments.refund.titleSentence });
  await expect(dialog.getByText(/opłacono przelewem/)).toBeVisible();
  await dialog.getByLabel(pl.admin.payments.refund.reason).selectOption('requested_by_customer');
  await dialog.getByLabel(pl.admin.payments.refund.amountLabel.replace('{currency}', 'PLN')).fill('20');
  const record = dialog.getByRole('button', { name: pl.admin.payments.refund.transferRecord });
  await expect(record).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await record.click();
  await expect(dialog).not.toBeVisible();

  await expect.poll(async () => (await checked(await db.from('payment_transactions').select('status,refunded_amount').eq('id', order.id).single()))).toEqual({ status: 'partially_refunded', refunded_amount: 2000 });
  const recorded = await checked(await db.from('transfer_refunds').select('amount').eq('transaction_id', order.id));
  expect(recorded).toEqual([{ amount: 2000 }]);
});

test('approving a refund request of a transfer order asks for the transfer and records it', async ({ page }) => {
  const order = await transferOrder();
  const request = await checked(await db.from('refund_requests').insert({
    transaction_id: order.id, product_id: productId, customer_email: `transfer-refund-${tag}@example.com`, requested_amount: 5000, currency: 'PLN', status: 'pending',
  }).select('id').single());
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');

  const unconfirmed = await page.request.patch(`/api/v1/refund-requests/${request.id}`, { data: { action: 'approve' } });
  expect(unconfirmed.status()).toBe(400);
  expect((await unconfirmed.json()).error.details.reason).toEqual(['bank_transfer_not_confirmed']);
  expect((await checked(await db.from('refund_requests').select('status').eq('id', request.id).single())).status).toBe('pending');

  const approved = await page.request.patch(`/api/v1/refund-requests/${request.id}`, { data: { action: 'approve', bank_transfer_sent: true } });
  expect(approved.status()).toBe(200);
  expect((await approved.json()).data).toMatchObject({ status: 'approved', refund_method: 'bank_transfer', refunded_amount: 5000 });
  expect(await checked(await db.from('payment_transactions').select('status,refunded_amount').eq('id', order.id).single())).toEqual({ status: 'refunded', refunded_amount: 5000 });
  expect((await checked(await db.from('refund_requests').select('status').eq('id', request.id).single())).status).toBe('approved');
});

test('the approval dialog shows and refunds the amount the buyer asked for @J34', async ({ page }) => {
  // A request for 15 of 50: approving without another amount returns 15, as the dialog says.
  const order = await transferOrder();
  const email = `transfer-refund-${tag}-partial@example.com`;
  await checked(await db.from('refund_requests').insert({
    transaction_id: order.id, product_id: productId, customer_email: email, requested_amount: 1500, currency: 'PLN', status: 'pending',
  }).select('id').single());
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await openRefundRequestsForProduct(page, productId);
  const row = page.getByRole('row').filter({ hasText: email });
  await row.getByRole('button', { name: pl.refundRequests.approve, exact: true }).click();

  await expect(page.getByText(/^Kwota 15,00\s*zł została odesłana kupującemu przelewem$/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: pl.refundRequests.confirmApproveTransfer }).click();

  await expect.poll(async () => (await checked(await db.from('payment_transactions').select('status,refunded_amount').eq('id', order.id).single())))
    .toEqual({ status: 'partially_refunded', refunded_amount: 1500 });
});
