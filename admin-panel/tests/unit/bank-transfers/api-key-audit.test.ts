/** A transfer changed with an API key names that key in the audit log. REQUIRES: Supabase running locally. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { elapse, markPaid, operate, order, place, product, sql } from './kit';

const keys = (id: string) => sql(`SELECT new_values->>'action' || '=' || coalesce(new_values->>'api_key_id','') FROM public.audit_log
  WHERE new_values->>'transaction_id'='${id}' AND new_values->>'action' IN ('mark-paid','cancel','invoice-issued','order.reopened') ORDER BY 1;`).split('\n');
const placed = async () => (await place({ productId: (await product()).id, email: `bt-key-${randomUUID()}@example.com` })).id;
const payment = async (id: string) => ({ action: 'mark-paid', amount: Math.round((await order(id)).amount), paidAt: new Date(Date.now() - 5000).toISOString() });

describe('audit of a transfer operation', () => {
  it.each(['mark-paid', 'cancel', 'invoice-issued'])('names the API key that ran %s', async action => {
    const id = await placed(), key = randomUUID();
    const input = action === 'mark-paid' ? await payment(id) : action === 'cancel' ? { action, reason: 'Customer request' } : { action };
    expect(await operate(id, input, key)).toMatchObject({ success: true });
    expect(keys(id)).toEqual([`${action}=${key}`]);
  });
  it('names no key for the panel', async () => {
    const id = await placed();
    expect(await markPaid(id)).toMatchObject({ success: true });
    expect(keys(id)).toEqual(['mark-paid=']);
  });
  it('names the key in both records of an accepted late transfer', async () => {
    const id = await placed(), key = randomUUID();
    elapse(id, 1);
    expect(await operate(id, { action: 'cancel', reason: 'No payment' })).toMatchObject({ success: true });
    expect(await operate(id, { ...await payment(id), acceptCancelled: true, reason: 'Money arrived' }, key)).toMatchObject({ success: true });
    expect(keys(id)).toEqual(['cancel=', `order.reopened=${key}`]);
  });
});
