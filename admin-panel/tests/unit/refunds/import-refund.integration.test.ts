/**
 * A refund of an order paid outside Sellf (history import) is only recorded: the seller confirms the money
 * went back outside Sellf, Stripe is never called. REQUIRES: Supabase running locally.
 * @see src/lib/refunds/issue.ts, src/lib/refunds/payment-status.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (record_transfer_refund)
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stripeCalls = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => {
    stripeCalls.push('getStripeServer');
    return new Proxy({}, { get: (_target, name) => { stripeCalls.push(String(name)); throw new Error('Stripe must not be called'); } });
  },
}));
import { createAdminClient } from '@/lib/supabase/admin';
import { issueRefund } from '@/lib/refunds/issue';
import { refundMethod } from '@/lib/refunds/payment-status';
import { buildTransferRefundIssuedPayload } from '@/lib/services/refund-webhook-payload';

const db = createAdminClient();
let admin: string, product: string, batch: string, tx: string;

beforeEach(async () => {
  stripeCalls.length = 0;
  [admin, product, batch, tx] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const suffix = tx.slice(0, 8);
  expect((await db.auth.admin.createUser({ id: admin, email: `w414-admin-${suffix}@example.com`, email_confirm: true })).error).toBeNull();
  expect((await db.from('admin_users').insert({ user_id: admin })).error).toBeNull();
  expect((await db.from('products').insert({ id: product, name: 'Imported', slug: `w414-refund-${suffix}`, price: 199, currency: 'PLN' })).error).toBeNull();
  expect((await db.from('import_batches').insert({ id: batch, source_system: 'w414refund', created_by: admin })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: `w414-buyer-${suffix}@example.com`,
    amount: 19900, currency: 'PLN', status: 'completed', payment_provider: 'import', pricing_snapshot_version: 1, paid_at: new Date().toISOString(),
    fulfillment_pending: false, source_system: 'w414refund', source_ref: `order-${suffix}`, import_batch_id: batch })).error).toBeNull();
});

afterEach(async () => {
  await db.from('transfer_refunds').delete().eq('transaction_id', tx);
  await db.from('business_events').delete().eq('payload->>transactionId', tx);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('import_batches').delete().eq('id', batch);
  await db.from('products').delete().eq('id', product);
  await db.from('admin_users').delete().eq('user_id', admin);
  await db.auth.admin.deleteUser(admin);
});

const refund = (bankTransferSent: boolean) => issueRefund({ db, transactionId: tx, source: 'admin', adminId: admin,
  actor: { type: 'user', id: admin }, reason: 'requested_by_customer', bankTransferSent });

describe('refund of an imported order', () => {
  it('is recorded, never sent through Stripe', () => {
    expect(refundMethod({ payment_provider: 'import', stripe_payment_intent_id: null })).toBe('external');
  });

  it('records the full refund after the seller confirms it, without calling Stripe', async () => {
    const result = await refund(true);
    expect(result).toMatchObject({ ok: true, method: 'external', recorded: true, paymentStatus: 'refunded', totalRefunded: 19900 });
    expect(stripeCalls).toEqual([]);
    const { data } = await db.from('payment_transactions').select('status,refunded_amount').eq('id', tx).single();
    expect(data).toEqual({ status: 'refunded', refunded_amount: 19900 });
    // refund.issued tells receivers the money went back outside Sellf, not by a Sellf bank transfer.
    const { data: event } = await db.from('business_events').select('payload').eq('event_type', 'refund.issued').eq('payload->>transactionId', tx).single();
    const payload = await buildTransferRefundIssuedPayload(db, event!.payload as unknown as Parameters<typeof buildTransferRefundIssuedPayload>[1]);
    expect(payload.refund).toMatchObject({ method: 'external', stripeRefundId: null, amount: 19900, isFullRefund: true });
  });

  it('asks for the confirmation of a refund made outside Sellf before recording anything', async () => {
    expect(await refund(false)).toEqual({ ok: false, error: 'external_refund_not_confirmed' });
    expect(stripeCalls).toEqual([]);
    expect((await db.from('transfer_refunds').select('id').eq('transaction_id', tx)).data).toEqual([]);
  });

  it('a repeat answers what its own refund left, also after a later refund', async () => {
    const partial = (idempotencyKey: string, amount: number) => issueRefund({ db, transactionId: tx, source: 'api', adminId: admin,
      actor: { type: 'user', id: admin }, bankTransferSent: true, idempotencyKey, amount });
    expect(await partial('first', 5000)).toMatchObject({ ok: true, replayed: false, paymentStatus: 'partially_refunded', totalRefunded: 5000 });
    expect(await partial('second', 14900)).toMatchObject({ ok: true, replayed: false, paymentStatus: 'refunded', totalRefunded: 19900 });

    expect(await partial('first', 5000)).toMatchObject({ ok: true, replayed: true, paymentStatus: 'partially_refunded', totalRefunded: 5000 });
    expect(await partial('second', 14900)).toMatchObject({ ok: true, replayed: true, paymentStatus: 'refunded', totalRefunded: 19900 });
  });
});

