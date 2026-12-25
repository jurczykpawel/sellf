/**
 * #177: the seller's answer to a refund request reaches the buyer, only for decisions taken with that
 * promise. Older notes may have been written for the seller alone and stay unreadable to the buyer.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const email = `refund-note-${stamp}@example.com`;
let buyer: SupabaseClient;
let userId = '', productId = '', transactionId = '', requestId = '';

const ok = <T>({ data, error }: { data: T; error: unknown }): T => { if (error) throw error; return data; };
const decide = async (status: string, expected: string, message: string | null) => ok(await service.rpc('decide_refund_request', {
  p_request_id: requestId, p_status: status, p_admin_id: userId, p_admin_response: message, p_actor: { type: 'user', id: userId }, p_expected_status: expected,
  ...(status === 'pending' ? { p_decided_at: ok(await service.from('refund_requests').select('processed_at').eq('id', requestId).single()).processed_at } : {}),
}));
const seen = async () => ok(await buyer.from('refund_requests').select('status, buyer_message').eq('id', requestId).single());

beforeAll(async () => {
  userId = ok(await service.auth.admin.createUser({ email, password: 'password123', email_confirm: true })).user!.id;
  productId = ok(await service.from('products').insert({ name: `Refund note ${stamp}`, slug: `refund-note-${stamp}`, price: 50,
    currency: 'PLN', is_active: true, is_refundable: true, refund_period_days: 30 }).select('id').single()).id;
  transactionId = ok(await service.from('payment_transactions').insert({ session_id: `cs_test_note_${stamp.replace(/-/g, '')}`,
    product_id: productId, user_id: userId, customer_email: email, amount: 5000, currency: 'PLN', status: 'completed' }).select('id').single()).id;
  requestId = ok(await service.from('refund_requests').insert({ transaction_id: transactionId, user_id: userId, customer_email: email,
    product_id: productId, requested_amount: 5000, currency: 'PLN', admin_response: 'private note from before' }).select('id').single()).id;
  buyer = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options);
  ok(await buyer.auth.signInWithPassword({ email, password: 'password123' }));
});
afterAll(async () => {
  await service.from('refund_requests').delete().eq('id', requestId);
  await service.from('payment_transactions').delete().eq('id', transactionId);
  await service.from('products').delete().eq('id', productId);
  await service.auth.admin.deleteUser(userId);
});

describe('refund decision message for the buyer', () => {
  it('keeps the seller-side note column unreadable to the buyer', async () => {
    const { data, error } = await buyer.from('refund_requests').select('admin_response').eq('id', requestId);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
    expect((await seen()).buyer_message).toBeNull();
  });
  it('shows the answer of a decision, hides it when the decision is taken back, and keeps it on a new one', async () => {
    await decide('rejected', 'pending', 'The course is already finished');
    expect(await seen()).toEqual({ status: 'rejected', buyer_message: 'The course is already finished' });
    ok(await service.from('refund_requests').update({ status: 'pending' }).eq('id', requestId));
    await decide('approved', 'pending', 'Money back on Monday');
    expect((await seen()).buyer_message).toBe('Money back on Monday');
    await decide('pending', 'approved', null);
    expect(await seen()).toEqual({ status: 'pending', buyer_message: null });
    await decide('rejected', 'pending', null);
    expect((await seen()).buyer_message).toBeNull();
  });
  it('drops the old answer when the buyer asks again, and keeps a new one given without decide_refund_request', async () => {
    ok(await service.from('refund_requests').update({ status: 'cancelled', buyer_message: 'Old answer', admin_response: 'Old answer' }).eq('id', requestId));
    expect(ok(await buyer.rpc('create_refund_request', { transaction_id_param: transactionId, reason_param: 'again' }))).toMatchObject({ success: true });
    expect(await seen()).toEqual({ status: 'pending', buyer_message: null });

    const adminEmail = `refund-note-admin-${stamp}@example.com`;
    const adminId = ok(await service.auth.admin.createUser({ email: adminEmail, password: 'password123', email_confirm: true })).user!.id;
    try {
      ok(await service.from('admin_users').insert({ user_id: adminId }));
      const admin = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options);
      ok(await admin.auth.signInWithPassword({ email: adminEmail, password: 'password123' }));
      ok(await service.from('refund_requests').update({ buyer_message: 'Stale' }).eq('id', requestId));
      expect(ok(await admin.rpc('process_refund_request', { request_id_param: requestId, action_param: 'reject', admin_response_param: 'Not this time' })))
        .toMatchObject({ success: true });
      expect(await seen()).toEqual({ status: 'rejected', buyer_message: 'Not this time' });
    } finally {
      await service.from('admin_users').delete().eq('user_id', adminId);
      await service.auth.admin.deleteUser(adminId);
    }
  });
});
