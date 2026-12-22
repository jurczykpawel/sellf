/**
 * A dispute on a payment held for the administrator (no order) is acknowledged (W362r) only after it is recorded on
 * that payment's reconciliation record: Stripe does not redeliver it, so the record is what keeps it visible in
 * Payments and what a later completion applies. While it is open the payment stays listed and cannot be marked decided.
 * @see src/app/api/webhooks/stripe/dispute-handlers.ts
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { listPaymentsNeedingReconciliation, markPaymentReconciliationResolved, PAYMENT_RECONCILIATION_ACTION } from '@/lib/stripe/payment-reconciliation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const created: string[] = [];
let admin = '';
beforeAll(async () => {
  const { data, error } = await db.auth.admin.createUser({ email: `held-dispute-${crypto.randomUUID()}@example.com`, email_confirm: true });
  expect(error).toBeNull(); admin = data.user!.id;
});
afterEach(async () => { if (created.length) await db.from('admin_actions').delete().in('id', created.splice(0)); });
afterAll(async () => {
  await db.from('audit_log').delete().eq('performed_by', admin);
  await db.auth.admin.deleteUser(admin);
});

async function heldRecord(extra: Record<string, unknown> = {}) {
  const paymentIntentId = `pi_held_dispute_${crypto.randomUUID().slice(0, 8)}`;
  const { data, error } = await db.from('admin_actions').insert({
    action: PAYMENT_RECONCILIATION_ACTION, target_type: 'stripe_payment', target_id: paymentIntentId,
    details: { reason: 'below_minimum', product_id: crypto.randomUUID(), session_id: 'cs_held', payment_intent_id: paymentIntentId,
      amount: 1000, currency: 'PLN', customer_email: 'held@example.com', event_type: 'checkout.session.completed',
      severity: 'WARNING', context: 'payment_reconciliation', ...extra },
  }).select('id').single();
  expect(error).toBeNull(); created.push(data!.id);
  return { id: data!.id as string, paymentIntentId };
}

function stripeFor(paymentIntentId: string) {
  return { charges: { retrieve: async () => ({ id: 'ch_held', payment_intent: paymentIntentId, amount_refunded: 0 }) } } as unknown as Stripe;
}
const dispute = (status: Stripe.Dispute.Status) => ({ id: 'dp_held_1', charge: 'ch_held', status, amount: 1000, currency: 'pln',
  reason: 'fraudulent', created: 1765000000 }) as Stripe.Dispute;
const details = async (id: string) => (await db.from('admin_actions').select('details').eq('id', id).single()).data!.details as Record<string, any>;

it('records the dispute on the held payment before acknowledging it, keeping the other details', async () => {
  const { id, paymentIntentId } = await heldRecord();
  const result = await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(paymentIntentId), false);
  expect(result.processed).toBe(true);
  const recorded = await details(id);
  expect(recorded).toMatchObject({ reason: 'below_minimum', amount: 1000, dispute_open: true });
  expect(recorded.disputes.dp_held_1).toEqual({ id: 'dp_held_1', status: 'needs_response', closed: false, amount: 1000,
    currency: 'PLN', reason: 'fraudulent', created: new Date(1765000000 * 1000).toISOString(),
    event_created: expect.any(String) });
});

it('updates the recorded dispute when it closes and never reopens a closed one', async () => {
  const { id, paymentIntentId } = await heldRecord();
  await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(paymentIntentId), false);
  await handleChargeDispute(dispute('lost'), db as never, stripeFor(paymentIntentId), true);
  expect(await details(id)).toMatchObject({ dispute_open: false, disputes: { dp_held_1: { status: 'lost', closed: true } } });
  await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(paymentIntentId), false);
  expect(await details(id)).toMatchObject({ dispute_open: false, disputes: { dp_held_1: { status: 'lost', closed: true } } });
});

it('keeps a decided payment listed while its dispute is open and refuses the decision until it closes', async () => {
  const resolvedHeld = await heldRecord({ resolution: 'refunded', resolved_at: new Date().toISOString() });
  const open = await heldRecord();
  for (const held of [resolvedHeld, open]) {
    await handleChargeDispute(dispute('needs_response'), db as never, stripeFor(held.paymentIntentId), false);
  }
  const listed = await listPaymentsNeedingReconciliation(db as never, 500);
  const row = listed.find(p => p.id === open.id)!;
  expect(listed.map(p => p.id)).toContain(resolvedHeld.id);
  expect(row).toMatchObject({ disputeOpen: true, disputes: [{ id: 'dp_held_1', status: 'needs_response', closed: false,
    amount: 1000, currency: 'PLN', reason: 'fraudulent' }] });
  expect(await markPaymentReconciliationResolved(db as never, open.id, admin)).toBe(false);
  expect(await details(open.id)).not.toHaveProperty('resolution');

  await handleChargeDispute(dispute('won'), db as never, stripeFor(open.paymentIntentId), true);
  await handleChargeDispute(dispute('won'), db as never, stripeFor(resolvedHeld.paymentIntentId), true);
  expect((await listPaymentsNeedingReconciliation(db as never, 500)).map(p => p.id)).not.toContain(resolvedHeld.id);
  expect(await markPaymentReconciliationResolved(db as never, open.id, admin)).toBe(true);
});
