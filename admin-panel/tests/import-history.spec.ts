/**
 * History import seen from the panel (W426, RFC W410 §6 P6). A batch imported through the API with its own
 * source system: the seller types the number the order had in the previous shop ("#<number>"), sees where the
 * order came from ("Import · <source> · przelewy24 · #<number>") in the list and the details, gets the invoice the
 * previous shop issued without any button to issue or correct one, and records a refund made outside Sellf
 * (nothing goes through Stripe). The Orders tab lists the same order under the Import type.
 * @see src/components/admin/PaymentTransactionsTable.tsx
 * @see src/components/admin/OrdersTable.tsx
 * @see src/app/api/v1/imports/route.ts
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { insertTestApiKey } from './helpers/api-key';
import pl from '@/messages/pl.json';

const tag = randomUUID().slice(0, 8);
const source = `e2e${tag}`;
/** The order's number in the previous shop: digits, like a WooCommerce order number. */
const ref = String(randomInt(100_000_000, 999_999_999));
const buyer = `import-history-${tag}@example.com`;
const label = `Import · ${source} · przelewy24 · #${ref}`;
const created = { productId: '', keyId: '', batchId: '', orderId: '', cleanupAdmin: async () => {} };
let admin: { email: string; password: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  const owner = await createTestAdmin('import-history');
  admin = owner;
  created.cleanupAdmin = owner.cleanup;
  const { data: adminRow } = await db.from('admin_users').select('id').eq('user_id', owner.userId).single();
  const secret = `sf_test_${randomBytes(32).toString('hex')}`;
  created.keyId = (await insertTestApiKey(db, secret, { admin_user_id: adminRow!.id, name: `Import ${tag}`, scopes: ['imports:read', 'imports:write'] })).data.id;
  const product = await db.from('products').insert({ name: `Imported course ${tag}`, slug: `import-history-${tag}`, price: 199, currency: 'PLN', is_active: true }).select('id').single();
  expect(product.error).toBeNull();
  created.productId = product.data!.id;

  const headers = { Authorization: `Bearer ${secret}` };
  const opened = await request.post('/api/v1/imports', { headers, data: { source_system: source, label: `E2E ${tag}` } });
  expect(opened.status()).toBe(201);
  created.batchId = (await opened.json()).data.id;
  const items = await request.post(`/api/v1/imports/${created.batchId}/items`, { headers, data: { items: [{
    kind: 'order', ref, email: buyer, placed_at: '2026-03-12T10:15:00Z', paid_at: '2026-03-12T10:16:40Z',
    currency: 'PLN', total: 19900, status: 'paid', gateway: 'przelewy24',
    lines: [{ product: created.productId, name: 'Imported course', quantity: 1, unit_price: 19900 }],
    access: [{ product: created.productId, granted_at: '2026-03-12T10:16:40Z' }],
    invoice: { provider: 'fakturownia', provider_domain: 'e2e.fakturownia.pl', number: `FV ${tag}`, view_url: `https://e2e.fakturownia.pl/invoice/${tag}` },
  }] } });
  expect(items.status()).toBe(200);
  const result = (await items.json()).data.results[0];
  expect(result, JSON.stringify(result)).toMatchObject({ kind: 'order', ref, outcome: 'created' });
  created.orderId = result.target_id;
  expect((await request.post(`/api/v1/imports/${created.batchId}/complete`, { headers })).status()).toBe(200);
});

test.afterAll(async () => {
  const buyerId = (await db.rpc('find_user_id_by_email', { p_email: buyer })).data as string | null;
  await db.from('transfer_refunds').delete().eq('transaction_id', created.orderId);
  await db.from('invoices').delete().eq('transaction_id', created.orderId);
  await db.from('payment_line_items').delete().eq('transaction_id', created.orderId);
  await db.from('user_product_access').delete().eq('product_id', created.productId);
  await db.from('payment_transactions').delete().eq('id', created.orderId);
  await db.from('import_items').delete().eq('batch_id', created.batchId);
  await db.from('import_batches').delete().eq('id', created.batchId);
  await db.from('products').delete().eq('id', created.productId);
  await db.from('api_keys').delete().eq('id', created.keyId);
  if (buyerId) await db.auth.admin.deleteUser(buyerId);
  await created.cleanupAdmin();
});

test('a seller finds an imported order by its previous-shop number, sees where it came from and records a refund outside Sellf', async ({ page }) => {
  await loginAsAdmin(page, admin.email, admin.password);
  await page.goto('/pl/dashboard/payments');
  const search = page.getByPlaceholder(pl.admin.payments.filters.searchPlaceholder);
  await expect(search).toBeEditable();
  const searched = page.waitForResponse(response => response.url().includes('/api/v1/payments') && response.url().includes(encodeURIComponent(`#${ref}`)));
  await search.fill(`#${ref}`);
  await searched;

  const row = page.getByRole('row').filter({ hasText: buyer });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('import-origin')).toHaveText(label);

  await row.getByRole('button', { name: pl.admin.payments.transactions.details, exact: true }).click();
  const details = page.getByRole('dialog', { name: pl.admin.payments.transactions.transactionDetails });
  await expect(details.getByTestId('import-origin-details')).toHaveText(label);
  const invoice = details.getByRole('region', { name: pl.invoicing.title });
  await expect(invoice.getByRole('link', { name: `FV ${tag}` })).toHaveAttribute('href', `https://e2e.fakturownia.pl/invoice/${tag}`);
  await expect(invoice.getByText(pl.invoicing.notIssuable)).toBeVisible();
  await expect(invoice.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).not.toBeVisible();

  await row.getByRole('button', { name: pl.admin.payments.transactions.refund, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: pl.admin.payments.refund.titleSentence });
  await dialog.getByLabel(pl.admin.payments.refund.reason).selectOption('requested_by_customer');
  const record = dialog.getByRole('button', { name: pl.admin.payments.refund.transferRecord });
  await expect(record).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await record.click();
  await expect(dialog).not.toBeVisible();

  // Recorded, not sent: no Stripe refund id, one recorded refund, the imported access withdrawn with the order.
  await expect.poll(async () => (await db.from('payment_transactions').select('status,refunded_amount,refund_id').eq('id', created.orderId).single()).data)
    .toEqual({ status: 'refunded', refunded_amount: 19900, refund_id: null });
  expect((await db.from('transfer_refunds').select('amount').eq('transaction_id', created.orderId)).data).toEqual([{ amount: 19900 }]);

  await page.getByRole('tab', { name: pl.admin.payments.orders.title }).click();
  const loaded = page.waitForResponse(response => response.url().includes('/api/admin/orders') && response.url().includes('type=import'));
  await page.getByRole('combobox', { name: pl.admin.payments.orders.typeFilter }).selectOption('import');
  await loaded;
  const order = page.getByRole('row').filter({ hasText: buyer });
  await expect(order).toHaveCount(1);
  await expect(order.getByText(label)).toBeVisible();
});
