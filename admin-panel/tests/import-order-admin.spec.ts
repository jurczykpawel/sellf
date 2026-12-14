/**
 * An order imported from a previous shop in the admin payments view: Sellf offers no invoice for it and a
 * refund is only recorded (the seller returned the money outside Sellf), never sent through Stripe.
 * @see src/components/admin/PaymentTransactionsTable.tsx
 * @see src/lib/refunds/issue.ts, src/lib/invoicing/service.ts
 */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import pl from '@/messages/pl.json';

async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<NonNullable<T>> { if (error) throw error; return data!; }

const tag = randomUUID().slice(0, 8);
const batchId = randomUUID();
let productId: string;
let order: { id: string; order_number: number };

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  productId = (await checked(await db.from('products').insert({ name: `Imported ${tag}`, slug: `imported-${tag}`, price: 199, currency: 'PLN', is_active: true }).select('id').single())).id;
  await checked(await db.from('import_batches').insert({ id: batchId, source_system: 'e2eimport', created_by: randomUUID() }).select('id').single());
  const tx = await checked(await db.from('payment_transactions').insert({
    product_id: productId, customer_email: `imported-${tag}@example.com`, amount: 19900, currency: 'PLN', status: 'completed',
    payment_provider: 'import', pricing_snapshot_version: 1, paid_at: new Date().toISOString(), fulfillment_pending: false,
    source_system: 'e2eimport', source_ref: tag, source_gateway: 'Tpay', import_batch_id: batchId,
  }).select('id,order_number').single());
  order = { id: tx.id, order_number: tx.order_number! };
});
test.afterAll(async () => {
  await db.from('transfer_refunds').delete().eq('transaction_id', order.id);
  await db.from('payment_transactions').delete().eq('id', order.id);
  await db.from('import_batches').delete().eq('id', batchId);
  await db.from('products').delete().eq('id', productId);
});

test('an imported order offers no invoice and records a refund made outside Sellf', async ({ page }) => {
  await loginAsAdmin(page, 'demo@sellf.app', 'demo123');
  await page.goto(`/pl/dashboard/payments?order=${order.order_number}`);
  const details = page.getByRole('dialog', { name: 'Szczegóły transakcji' });
  await expect(details).toBeVisible();
  await expect(details.getByText(`imported-${tag}@example.com`).first()).toBeVisible();
  await expect(details.getByRole('region', { name: pl.invoicing.title })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).not.toBeVisible();

  await page.getByRole('button', { name: pl.admin.payments.transactions.refund, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: pl.admin.payments.refund.titleSentence });
  await expect(dialog.getByText(/opłacono poza Sellf/)).toBeVisible();
  await dialog.getByLabel(pl.admin.payments.refund.reason).selectOption('requested_by_customer');
  const record = dialog.getByRole('button', { name: pl.admin.payments.refund.transferRecord });
  await expect(record).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await record.click();
  await expect(dialog).not.toBeVisible();

  await expect.poll(async () => (await checked(await db.from('payment_transactions').select('status,refunded_amount').eq('id', order.id).single())))
    .toEqual({ status: 'refunded', refunded_amount: 19900 });
  expect(await checked(await db.from('transfer_refunds').select('amount').eq('transaction_id', order.id))).toEqual([{ amount: 19900 }]);
});
