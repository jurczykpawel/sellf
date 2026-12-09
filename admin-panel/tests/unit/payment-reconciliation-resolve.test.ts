/**
 * An administrator closes a "payment awaiting a decision" once decided (W360r): the record keeps the
 * decision and who made it, and leaves the list. Unknown or other audit records are not touched.
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it } from 'vitest';
import { listPaymentsNeedingReconciliation, markPaymentReconciliationResolved, PAYMENT_RECONCILIATION_ACTION } from '@/lib/stripe/payment-reconciliation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const created: string[] = [];
afterEach(async () => { if (created.length) await db.from('admin_actions').delete().in('id', created.splice(0)); });

async function record(action = PAYMENT_RECONCILIATION_ACTION) {
  const { data, error } = await db.from('admin_actions').insert({
    action, target_type: 'stripe_payment', target_id: `pi_resolve_${crypto.randomUUID()}`,
    details: { reason: 'order_mismatch', order_number: 7, product_id: crypto.randomUUID(), session_id: null, payment_intent_id: null,
      amount: 1000, currency: 'PLN', customer_email: 'held@example.com', event_type: 'checkout.session.completed', severity: 'WARNING', context: 'payment_reconciliation' },
  }).select('id').single();
  expect(error).toBeNull(); created.push(data!.id); return data!.id as string;
}

it('marks a payment as resolved by the administrator and removes it from the list', async () => {
  const id = await record();
  const admin = crypto.randomUUID();
  expect((await listPaymentsNeedingReconciliation(db as never, 500)).map(p => p.id)).toContain(id);
  expect(await markPaymentReconciliationResolved(db as never, id, admin)).toBe(true);
  expect((await listPaymentsNeedingReconciliation(db as never, 500)).map(p => p.id)).not.toContain(id);
  const { data } = await db.from('admin_actions').select('details').eq('id', id).single();
  expect(data!.details).toMatchObject({ resolution: 'resolved', resolved_by: admin, reason: 'order_mismatch', order_number: 7 });
  expect(Date.parse((data!.details as { resolved_at: string }).resolved_at)).not.toBeNaN();
});

it('does not touch an unknown id or another audit record', async () => {
  const other = await record('product_updated');
  expect(await markPaymentReconciliationResolved(db as never, crypto.randomUUID(), crypto.randomUUID())).toBe(false);
  expect(await markPaymentReconciliationResolved(db as never, other, crypto.randomUUID())).toBe(false);
  const { data } = await db.from('admin_actions').select('details').eq('id', other).single();
  expect(data!.details).not.toHaveProperty('resolution');
});
