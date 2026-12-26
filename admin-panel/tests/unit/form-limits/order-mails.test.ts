/** Mails about bank transfer orders have their own daily total. @see lib/auth/magic-link/address-limit.ts */
import { db, network, address, product } from './helpers';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
const deliver = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink: deliver }));
import { allowMailToAddress } from '@/lib/auth/magic-link/address-limit';
import { sendOrderNotice } from '@/lib/orders/transfer-mail';
import { sendParticipantsNotice } from '@/lib/orders/participants-service';

beforeEach(() => deliver.mockReset().mockResolvedValue({ ok: true }));

describe('order mails', () => {
  useSupabaseBuyerEmails();
  async function transfer(email: string, productId: string) {
    const order = randomUUID();
    const made = await db.from('payment_transactions').insert({ id: order, product_id: productId, customer_email: email, amount: 1000, currency: 'PLN', payment_provider: 'bank_transfer', pricing_snapshot_version: 1, status: 'awaiting_payment', metadata: { locale: 'en' } });
    expect(made.error).toBeNull();
    return order;
  }

  it('leave the sign-in total untouched and stop at twenty a day', async () => {
    const item = await product({ price: 10 });
    const email = address('orders');
    for (let i = 0; i < 20; i++) expect((await sendOrderNotice(db as never, await transfer(email, item.id), 'placed')).outcome).toBe('sent');
    const held = await transfer(email, item.id);
    expect((await sendOrderNotice(db as never, held, 'placed')).outcome).toBe('refused');
    const row = await db.from('payment_transactions').select('transfer_mail_sent_at').eq('id', held).single();
    expect(row.data?.transfer_mail_sent_at).toBeNull();
    expect(await allowMailToAddress(email, network())).toBe(true);
  });

  it('count participant reminders with the order mails', async () => {
    const item = await product({ price: 10 });
    const email = address('participants');
    const order = await transfer(email, item.id);
    await db.from('payment_transactions').update({ status: 'completed' }).eq('id', order);
    expect(await sendParticipantsNotice(db as never, order)).toBe('sent');
    const rows = await db.from('application_rate_limits').select('action_type').eq('identifier', `email:${email}`);
    expect(rows.data?.map(r => r.action_type)).toEqual(['order_mail']);
  });
});
