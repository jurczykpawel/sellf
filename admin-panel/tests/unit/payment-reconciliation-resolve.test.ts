/**
 * An administrator closes a "payment awaiting a decision" once decided (W360r): the record keeps the
 * decision and who made it, and leaves the list. Unknown or other audit records are not touched.
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { listPaymentsNeedingReconciliation, markPaymentReconciliationResolved, PAYMENT_RECONCILIATION_ACTION } from '@/lib/stripe/payment-reconciliation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const created: string[] = [];
afterEach(async () => { if (created.length) await db.from('admin_actions').delete().in('id', created.splice(0)); });
// audit_log.performed_by references auth.users: the deciding administrator is a real user.
let admin = '';
beforeAll(async () => {
  const { data, error } = await db.auth.admin.createUser({ email: `resolve-${crypto.randomUUID()}@example.com`, email_confirm: true });
  expect(error).toBeNull(); admin = data.user!.id;
});
afterAll(async () => {
  await db.from('audit_log').delete().eq('performed_by', admin);
  await db.auth.admin.deleteUser(admin);
});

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
  expect((await listPaymentsNeedingReconciliation(db as never, 500)).map(p => p.id)).toContain(id);
  expect(await markPaymentReconciliationResolved(db as never, id, admin)).toBe(true);
  expect((await listPaymentsNeedingReconciliation(db as never, 500)).map(p => p.id)).not.toContain(id);
  const { data } = await db.from('admin_actions').select('details').eq('id', id).single();
  expect(data!.details).toMatchObject({ resolution: 'resolved', resolved_by: admin, reason: 'order_mismatch', order_number: 7 });
  expect(Date.parse((data!.details as { resolved_at: string }).resolved_at)).not.toBeNaN();
});

it('does not touch an unknown id or another audit record', async () => {
  const other = await record('product_updated');
  expect(await markPaymentReconciliationResolved(db as never, crypto.randomUUID(), admin)).toBe(false);
  expect(await markPaymentReconciliationResolved(db as never, other, admin)).toBe(false);
  const { data } = await db.from('admin_actions').select('details').eq('id', other).single();
  expect(data!.details).not.toHaveProperty('resolution');
});

it('writes an audit entry with who decided which payment', async () => {
  const id = await record();
  const { data: row } = await db.from('admin_actions').select('target_id').eq('id', id).single();
  expect(await markPaymentReconciliationResolved(db as never, id, admin)).toBe(true);
  const { data: audit, error } = await db.from('audit_log').select('table_name, operation, performed_by, performed_at, new_values')
    .eq('performed_by', admin).contains('new_values', { record_id: id });
  expect(error).toBeNull();
  expect(audit).toHaveLength(1);
  expect(audit![0]).toMatchObject({ table_name: 'admin_actions', operation: 'UPDATE', performed_by: admin,
    new_values: { event: 'payment_reconciliation_resolved', record_id: id, payment_id: row!.target_id } });
  expect(Date.parse(audit![0].performed_at)).not.toBeNaN();
});

it('keeps details another writer added while the decision was being made', async () => {
  const id = await record();
  // Another writer (e.g. a dispute recorded by the webhook) adds a key right before the decision is written.
  const concurrentWrite = async () => {
    const { data } = await db.from('admin_actions').select('details').eq('id', id).single();
    await db.from('admin_actions').update({ details: { ...(data!.details as object), concurrent: 'kept' } }).eq('id', id);
  };
  let adminActionsCalls = 0;
  const racing = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'rpc') return async (...args: Parameters<typeof db.rpc>) => { await concurrentWrite(); return target.rpc(...args); };
      if (prop !== 'from') return Reflect.get(target, prop, receiver);
      return (table: string) => {
        if (table !== 'admin_actions' || ++adminActionsCalls !== 2) return target.from(table);
        return { update: (values: never) => ({ eq: (...a: never[]) => {
          // Boxed: the query builder is thenable and would run if returned from then().
          const done = concurrentWrite().then(() => ({ builder: target.from(table).update(values) }));
          // Rebuild the remaining filter chain once the concurrent write committed.
          const chain = (q: Promise<{ builder: unknown }>, calls: Array<[string, unknown[]]>): unknown => new Proxy({}, {
            get: (_t, m) => m === 'then'
              ? (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => q.then((boxed) => ({ builder: calls.reduce(
                  (acc: any, [name, params]) => acc[name](...params), (boxed as any).builder) })).then((b) => b.builder).then(res, rej)
              : (...params: unknown[]) => chain(q, [...calls, [String(m), params]]),
          });
          return chain(done, [['eq', a]]);
        } }) };
      };
    },
  });
  expect(await markPaymentReconciliationResolved(racing as never, id, admin)).toBe(true);
  const { data } = await db.from('admin_actions').select('details').eq('id', id).single();
  expect(data!.details).toMatchObject({ resolution: 'resolved', concurrent: 'kept' });
});

it('names the product of each awaiting payment, and none once the product is deleted', async () => {
  const product = await db.from('products').insert({ name: `Held course ${crypto.randomUUID().slice(0, 8)}`, slug: `held-${crypto.randomUUID()}`, price: 10, currency: 'PLN' }).select('id,name').single();
  expect(product.error).toBeNull();
  try {
    const kept = await record();
    await db.from('admin_actions').update({ details: { reason: 'order_mismatch', order_number: 7, product_id: product.data!.id, session_id: null, payment_intent_id: null,
      amount: 1000, currency: 'PLN', customer_email: 'held@example.com', event_type: 'checkout.session.completed', severity: 'WARNING', context: 'payment_reconciliation' } }).eq('id', kept);
    const deleted = await record();
    const listed = await listPaymentsNeedingReconciliation(db as never, 500);
    expect(listed.find(p => p.id === kept)?.productName).toBe(product.data!.name);
    expect(listed.find(p => p.id === deleted)?.productName).toBeNull();
  } finally {
    await db.from('products').delete().eq('id', product.data!.id);
  }
});
