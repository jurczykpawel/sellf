/**
 * A dispute recorded on a payment held for the administrator (no order) is applied by the completion of that order in
 * the same transaction (process_stripe_payment_completion_with_bump → _apply_held_payment_disputes): the order
 * completes with the dispute applied (access suspended, payment disputed) or nothing commits. The notification step
 * after completion (reconcileEarlyDisputes) still ends consistent when the payment is already partly refunded in
 * Stripe. A recorded dispute keeps the state of the newest Stripe event.
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql
 * @see src/lib/services/fulfill-paid-order.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { reconcileEarlyDisputes } from '@/lib/services/fulfill-paid-order';
import { PAYMENT_RECONCILIATION_ACTION } from '@/lib/stripe/payment-reconciliation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let productId = '', email = '', paymentIntentId = '', sessionId = '', recordId = '';

beforeEach(async () => {
  email = `held-completion-${crypto.randomUUID()}@example.com`;
  paymentIntentId = `pi_held_completion_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  sessionId = `cs_held_completion_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const product = await db.from('products').insert({ slug: `held-completion-${crypto.randomUUID()}`, name: 'Held course',
    price: 100, currency: 'PLN', is_active: true, vat_exempt: true, price_includes_vat: true }).select('id').single();
  expect(product.error).toBeNull(); productId = product.data!.id;
  const record = await db.from('admin_actions').insert({
    action: PAYMENT_RECONCILIATION_ACTION, target_type: 'stripe_payment', target_id: paymentIntentId,
    details: { reason: 'below_minimum', product_id: productId, session_id: sessionId, payment_intent_id: paymentIntentId,
      amount: 10000, currency: 'PLN', customer_email: email, event_type: 'checkout.session.completed',
      severity: 'WARNING', context: 'payment_reconciliation' },
  }).select('id').single();
  expect(record.error).toBeNull(); recordId = record.data!.id;
});
afterEach(async () => {
  await db.from('admin_actions').delete().eq('id', recordId);
  for (const table of ['guest_purchases', 'payment_transactions']) await db.from(table).delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
});

const dispute = (status: Stripe.Dispute.Status) => ({ id: `dp_${paymentIntentId}`, charge: 'ch_held', status, amount: 10000,
  currency: 'pln', reason: 'fraudulent', created: 1765000000 }) as Stripe.Dispute;
function stripeFor(amountRefunded = 0, listed: Stripe.Dispute[] = []) {
  return {
    charges: { retrieve: async () => ({ id: 'ch_held', payment_intent: paymentIntentId, amount_refunded: amountRefunded }) },
    disputes: { list: async () => ({ data: listed }), retrieve: async () => listed[0] },
  } as unknown as Stripe;
}
const complete = () => db.rpc('process_stripe_payment_completion_with_bump', {
  session_id_param: sessionId, product_id_param: productId, customer_email_param: email, amount_total: 10000,
  currency_param: 'PLN', stripe_payment_intent_id: paymentIntentId, allow_inactive_product_param: true,
});
const order = async () => (await db.from('payment_transactions').select('id, status')
  .eq('session_id', sessionId).maybeSingle()).data;
const guestAccess = async () => (await db.from('guest_purchases').select('id').eq('product_id', productId)).data ?? [];
const recordedDisputes = async () => ((await db.from('admin_actions').select('details').eq('id', recordId).single())
  .data!.details as { disputes: Record<string, { status: string }> }).disputes;

it('completes the held payment with its recorded dispute applied in the same transaction', async () => {
  expect((await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(), false, 1765000100)).processed).toBe(true);
  const result = await complete();
  expect(result.error).toBeNull();
  expect(result.data).toMatchObject({ success: true });
  const saved = await order();
  expect(saved).toMatchObject({ status: 'disputed' });
  const stored = await db.from('payment_disputes').select('transaction_id, status, closed').eq('stripe_dispute_id', dispute('needs_response').id).single();
  expect(stored.data).toEqual({ transaction_id: saved!.id, status: 'needs_response', closed: false });
  expect(await guestAccess()).toEqual([]);
});

it('commits nothing when a recorded dispute cannot be applied', async () => {
  const bad = { id: 'dp_bad', status: 'not_a_status', closed: false, amount: 10000, currency: 'PLN', reason: 'fraudulent',
    created: new Date().toISOString(), event_created: new Date().toISOString() };
  const { data } = await db.from('admin_actions').select('details').eq('id', recordId).single();
  await db.from('admin_actions').update({ details: { ...data!.details as object, disputes: { dp_bad: bad }, dispute_open: true } }).eq('id', recordId);
  const result = await complete();
  expect(result.error !== null || result.data?.success === false).toBe(true);
  expect((await order())?.status ?? 'none').not.toMatch(/completed|disputed/);
  expect(await guestAccess()).toEqual([]);
});

it('ends consistent when the held payment is already partly refunded in Stripe', async () => {
  await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(), false, 1765000100);
  expect((await complete()).data).toMatchObject({ success: true });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const partlyRefunded = stripeFor(3000, [dispute('needs_response')]);
    expect(await handleChargeDispute(dispute('needs_response'), db as never, partlyRefunded, false))
      .toMatchObject({ processed: true });
    await expect(reconcileEarlyDisputes(partlyRefunded, db as never, paymentIntentId)).resolves.toBeUndefined();
  } finally { log.mockRestore(); }
  expect(await order()).toMatchObject({ status: 'disputed' });
  expect(await guestAccess()).toEqual([]);
});

it('keeps the state of the newest Stripe event of a recorded dispute', async () => {
  await handleChargeDispute(dispute('under_review'), db as never, stripeFor(), false, 1765000200);
  await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(), false, 1765000100);
  expect((await recordedDisputes())[dispute('under_review').id]).toMatchObject({ status: 'under_review',
    event_created: new Date(1765000200 * 1000).toISOString() });
  await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(), false, 1765000300);
  expect((await recordedDisputes())[dispute('needs_response').id]).toMatchObject({ status: 'needs_response' });
});
