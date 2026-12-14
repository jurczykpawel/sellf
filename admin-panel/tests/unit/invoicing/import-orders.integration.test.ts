/**
 * An order paid outside Sellf (history import) was invoiced, if at all, by the previous shop: Sellf issues no
 * invoice for it, whether an admin asks for one, automatic issuance runs or a retry picks it up; the invoice
 * provider is never called. REQUIRES: Supabase running locally.
 * @see src/lib/invoicing/service.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => ({ issue: vi.fn(), findByExternalKey: vi.fn(), markPaid: vi.fn() }));
vi.mock('@/lib/invoicing/config', async original => ({
  ...await original<typeof import('@/lib/invoicing/config')>(),
  readInvoiceConfig: async () => ({ id: true, instance_id: 'w414', provider: 'fakturownia', domain: 'w414.fakturownia.pl', token: null,
    mode: 'auto', auto_since: '2000-01-01T00:00:00Z', exemption: '', template: '{product}' }),
  configuredProvider: async () => ({ id: 'fakturownia', ...provider }),
}));
import { createAdminClient } from '@/lib/supabase/admin';
import { issueInvoiceForTransaction } from '@/lib/invoicing/service';

const db = createAdminClient();
let admin: string, product: string, batch: string, tx: string;

beforeEach(async () => {
  vi.clearAllMocks();
  [admin, product, batch, tx] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const suffix = tx.slice(0, 8);
  expect((await db.from('products').insert({ id: product, name: 'Imported', slug: `w414-invoice-${suffix}`, price: 199, currency: 'PLN' })).error).toBeNull();
  expect((await db.from('import_batches').insert({ id: batch, source_system: 'w414invoice', created_by: admin })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: `w414-buyer-${suffix}@example.com`,
    amount: 19900, currency: 'PLN', status: 'completed', payment_provider: 'import', pricing_snapshot_version: 1, paid_at: new Date().toISOString(),
    fulfillment_pending: false, source_system: 'w414invoice', source_ref: `order-${suffix}`, import_batch_id: batch })).error).toBeNull();
  expect((await db.from('payment_line_items').insert({ transaction_id: tx, product_id: product, item_type: 'main_product', quantity: 1,
    unit_price: 199, total_price: 199, currency: 'PLN', product_name: 'Imported' })).error).toBeNull();
});

afterEach(async () => {
  await db.from('invoices').delete().eq('transaction_id', tx);
  await db.from('payment_line_items').delete().eq('transaction_id', tx);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('import_batches').delete().eq('id', batch);
  await db.from('products').delete().eq('id', product);
});

describe('invoices for imported orders', () => {
  it.each([
    ['an admin request', { manual: true }],
    ['automatic issuance', {}],
    ['a retry', { retry: true }],
  ])('refuses %s without calling the invoice provider', async (_name, options) => {
    expect(await issueInvoiceForTransaction(tx, { client: db, ...options })).toEqual({ success: false, error: 'Order is not invoiceable' });
    expect(provider.findByExternalKey).not.toHaveBeenCalled();
    expect(provider.issue).not.toHaveBeenCalled();
    expect((await db.from('invoices').select('id').eq('transaction_id', tx)).data).toEqual([]);
  });
});
