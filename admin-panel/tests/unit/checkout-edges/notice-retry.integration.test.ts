/** A refused notice about a transfer order waits its turn before it is sent again. */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: send }));
import { sendOrderNotice } from '@/lib/orders/transfer-mail';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const run = randomUUID().slice(0, 8);
let productId = '';
const orders: string[] = [];
afterAll(async () => {
  await db.from('payment_transactions').delete().in('id', orders);
  await db.from('products').delete().eq('id', productId);
});
beforeEach(() => { vi.stubEnv('CHECKOUT_BINDING_SECRET', 'x'.repeat(64)); vi.spyOn(console, 'error').mockImplementation(() => {}); send.mockReset().mockResolvedValue({ ok: false }); });

async function order() {
  if (!productId) {
    const made = await db.from('products').insert({ name: 'Notice', slug: `notice-${run}`, price: 10, currency: 'PLN', is_active: true }).select('id').single();
    productId = made.data!.id;
  }
  const id = randomUUID();
  orders.push(id);
  const { error } = await db.from('payment_transactions').insert({ id, product_id: productId, customer_email: `n-${run}@example.com`, amount: 1000, currency: 'PLN',
    payment_provider: 'bank_transfer', pricing_snapshot_version: 1, status: 'awaiting_payment', metadata: { locale: 'en' } });
  expect(error).toBeNull();
  return id;
}
const row = async (id: string) => (await db.from('payment_transactions').select('transfer_mail_sent_at,notice_mail_attempts,notice_mail_retry_at').eq('id', id).single()).data!;
const placed = async (id: string) => (await sendOrderNotice(db as never, id, 'placed')).outcome;

describe('refused transfer notice', () => {
  it('is tried again on the next run, then waits longer each time', async () => {
    const id = await order();
    expect(await placed(id)).toBe('refused');
    expect(await row(id)).toMatchObject({ transfer_mail_sent_at: null, notice_mail_attempts: 1, notice_mail_retry_at: null });
    expect(await placed(id)).toBe('refused');
    expect(Date.parse((await row(id)).notice_mail_retry_at!)).toBeGreaterThan(Date.now() + 60_000);
    expect(await placed(id)).toBe('skipped');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('is held for the administrator after the last attempt', async () => {
    const id = await order();
    await db.from('payment_transactions').update({ notice_mail_attempts: 29 }).eq('id', id);
    expect(await placed(id)).toBe('refused');
    expect((await row(id)).transfer_mail_sent_at).not.toBeNull();
    expect(await placed(id)).toBe('skipped');
  });
  it('starts over when the order changes its state, and after a delivery', async () => {
    const id = await order();
    await db.from('payment_transactions').update({ notice_mail_attempts: 5, notice_mail_retry_at: new Date(Date.now() + 3_600_000).toISOString() }).eq('id', id);
    await db.from('payment_transactions').update({ status: 'cancelled' }).eq('id', id);
    expect(await row(id)).toMatchObject({ notice_mail_attempts: 0, notice_mail_retry_at: null });
    send.mockResolvedValue({ ok: true });
    await db.from('payment_transactions').update({ notice_mail_attempts: 3 }).eq('id', id);
    expect((await sendOrderNotice(db as never, id, 'cancelled')).outcome).toBe('sent');
    expect((await row(id)).notice_mail_attempts).toBe(0);
  });
});
