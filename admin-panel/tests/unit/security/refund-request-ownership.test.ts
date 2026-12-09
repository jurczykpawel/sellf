/**
 * DB TEST: customers create refund requests only through create_refund_request,
 * and only for their own purchases
 *
 * REQUIRES: Supabase running locally (npx supabase start)
 *
 * @see supabase/migrations/20260924000000_access_scope_tightening.sql
 * @see supabase/migrations/20261118000000_release_2026_11_1.sql (requests only for paid orders)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
  throw new Error('Missing Supabase env variables for testing');
}

const CLIENT_OPTS = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, CLIENT_OPTS);
const PASSWORD = 'refund-owner-Test-123!';
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

type Buyer = { id: string; email: string; client: SupabaseClient };
let buyer: Buyer;
const buyers: Buyer[] = [];

/** create_refund_request allows 10 calls an hour per buyer, so each W365 case signs in its own buyer. */
async function createBuyer(label: string): Promise<Buyer> {
  const email = `refund-${label}-${buyers.length}-${RUN}@example.com`;
  const { data: created, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !created.user) throw error ?? new Error('createUser failed');
  const client = createClient(SUPABASE_URL, ANON_KEY, CLIENT_OPTS);
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signInError) throw signInError;
  const entry = { id: created.user.id, email, client };
  buyers.push(entry);
  return entry;
}
let productId: string;
const transactionIds: string[] = [];

async function createTransaction(
  userId: string | null,
  email: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const { data, error } = await admin
    .from('payment_transactions')
    .insert({
      session_id: `cs_refund_owner_${RUN.replace(/-/g, "_")}_${transactionIds.length}`,
      product_id: productId,
      user_id: userId,
      customer_email: email,
      amount: 5000,
      currency: 'USD',
      status: 'completed',
      ...overrides,
    })
    .select('id')
    .single();
  if (error) throw error;
  transactionIds.push(data.id);
  return data.id;
}

beforeAll(async () => {
  const { data: product, error: productError } = await admin
    .from('products')
    .insert({
      name: `Refund owner ${RUN}`,
      slug: `refund-owner-${RUN}`,
      price: 50,
      currency: 'USD',
      is_active: true,
      is_refundable: true,
      refund_period_days: 30,
    })
    .select('id')
    .single();
  if (productError) throw productError;
  productId = product.id;

  buyer = await createBuyer('owner');
});

afterAll(async () => {
  await admin.from('refund_requests').delete().in('transaction_id', transactionIds);
  await admin.from('payment_transactions').delete().in('id', transactionIds);
  if (productId) await admin.from('products').delete().eq('id', productId);
  for (const { id } of buyers) await admin.auth.admin.deleteUser(id);
});

describe('refund requests', () => {
  it('rejects a row inserted directly by a customer', async () => {
    const txId = await createTransaction(buyer.id, buyer.email);

    const { error } = await buyer.client.from('refund_requests').insert({
      transaction_id: txId,
      user_id: buyer.id,
      customer_email: buyer.email,
      product_id: productId,
      requested_amount: 5000,
      currency: 'USD',
      status: 'pending',
    });

    expect(error).not.toBeNull();
  });

  it('rejects a direct update by a customer', async () => {
    const txId = await createTransaction(buyer.id, buyer.email);
    const created = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });
    expect(created.data?.success).toBe(true);

    const { error } = await buyer.client
      .from('refund_requests')
      .update({ reason: 'changed' })
      .eq('transaction_id', txId);

    expect(error).not.toBeNull();
  });

  it('refuses a request for a purchase that has no account attached', async () => {
    const txId = await createTransaction(null, `guest-${RUN}@example.com`);

    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });

    expect(data?.success).toBe(false);
    const { data: rows } = await admin.from('refund_requests').select('id').eq('transaction_id', txId);
    expect(rows).toEqual([]);
  });

  it('does not report eligibility for another customer purchase', async () => {
    const txId = await createTransaction(null, `guest-elig-${RUN}@example.com`);

    const { data } = await buyer.client.rpc('check_refund_eligibility', { transaction_id_param: txId });

    expect(data?.eligible).toBe(false);
    expect(data?.amount).toBeUndefined();
  });

  it('accepts a request for the customer own purchase, priced from the transaction', async () => {
    const txId = await createTransaction(buyer.id, buyer.email);

    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });

    expect(data?.success).toBe(true);
    const { data: row } = await admin
      .from('refund_requests')
      .select('requested_amount, status')
      .eq('transaction_id', txId)
      .single();
    expect(row).toEqual({ requested_amount: 5000, status: 'pending' });
  });

  it.each(['awaiting_payment', 'pending', 'cancelled', 'disputed'])(
    'refuses a request for an order that is not paid or not refundable: %s',
    async status => {
      const buyer = await createBuyer('unpaid');
      const transfer = { payment_provider: 'bank_transfer', session_id: null, pricing_snapshot_version: 1 };
      const txId = await createTransaction(buyer.id, buyer.email, status === 'awaiting_payment' ? { status, ...transfer } : { status });

      const { data: eligibility } = await buyer.client.rpc('check_refund_eligibility', { transaction_id_param: txId });
      expect(eligibility).toMatchObject({ eligible: false, reason: 'payment_not_refundable' });

      const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });
      expect(data).toMatchObject({ success: false, error: 'payment_not_refundable' });

      const { data: rows } = await admin.from('refund_requests').select('id').eq('transaction_id', txId);
      expect(rows).toEqual([]);
      const { data: events } = await admin.from('business_events').select('event_type')
        .like('event_type', 'refund.%').eq('payload->order->>orderId', txId);
      expect(events).toEqual([]);

      const { data: purchases } = await buyer.client.rpc('get_user_purchases_with_refund_status');
      expect(purchases.find((row: { transaction_id: string }) => row.transaction_id === txId)?.refund_eligible).toBe(false);
    },
  );

  it('accepts a request for a partially refunded order', async () => {
    const buyer = await createBuyer('w365');
    const txId = await createTransaction(buyer.id, buyer.email, { status: 'partially_refunded', refunded_amount: 1000 });

    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });

    expect(data?.success).toBe(true);
    const { data: row } = await admin.from('refund_requests').select('requested_amount').eq('transaction_id', txId).single();
    expect(row?.requested_amount).toBe(4000);
  });

  it('blocks a second request while one is pending', async () => {
    const buyer = await createBuyer('w365');
    const txId = await createTransaction(buyer.id, buyer.email);
    expect((await buyer.client.rpc('create_refund_request', { transaction_id_param: txId })).data?.success).toBe(true);

    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });

    expect(data).toMatchObject({ success: false, error: 'request_already_exists' });
  });

  it('reopens an approval that refunded nothing once the order is paid', async () => {
    const buyer = await createBuyer('w365');
    const txId = await createTransaction(buyer.id, buyer.email);
    const { data: legacy } = await admin.from('refund_requests').insert({
      transaction_id: txId, user_id: buyer.id, customer_email: buyer.email, product_id: productId,
      requested_amount: 5000, currency: 'USD', status: 'approved', processed_at: new Date().toISOString(),
    }).select('id').single();

    const { data: eligibility } = await buyer.client.rpc('check_refund_eligibility', { transaction_id_param: txId });
    expect(eligibility?.eligible).toBe(true);
    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId, reason_param: 'paid late' });

    expect(data).toMatchObject({ success: true, request_id: legacy!.id, status: 'pending' });
    const { data: rows } = await admin.from('refund_requests')
      .select('id, status, reason, admin_id, processed_at').eq('transaction_id', txId);
    expect(rows).toEqual([{ id: legacy!.id, status: 'pending', reason: 'paid late', admin_id: null, processed_at: null }]);
    const { data: events } = await admin.from('business_events').select('event_type, payload')
      .eq('event_type', 'refund.requested').eq('payload->order->>orderId', txId);
    expect(events?.map(event => event.payload.refundRequest.statusBefore)).toEqual(['approved']);
  });

  it('keeps blocking when the approved request was actually refunded', async () => {
    const buyer = await createBuyer('w365');
    const txId = await createTransaction(buyer.id, buyer.email, { status: 'partially_refunded', refunded_amount: 2000 });
    await admin.from('refund_requests').insert({
      transaction_id: txId, user_id: buyer.id, customer_email: buyer.email, product_id: productId,
      requested_amount: 2000, currency: 'USD', status: 'approved',
    });

    const { data } = await buyer.client.rpc('create_refund_request', { transaction_id_param: txId });

    expect(data).toMatchObject({ success: false, error: 'request_already_exists' });
  });

  it('keeps one decision per order after a rejection', async () => {
    const buyer = await createBuyer('w365');
    const txId = await createTransaction(buyer.id, buyer.email);
    await admin.from('refund_requests').insert({
      transaction_id: txId, user_id: buyer.id, customer_email: buyer.email, product_id: productId,
      requested_amount: 5000, currency: 'USD', status: 'rejected',
    });

    const { data } = await buyer.client.rpc('check_refund_eligibility', { transaction_id_param: txId });

    expect(data).toMatchObject({ eligible: false, reason: 'request_already_exists', existing_request_status: 'rejected' });
  });
});
