import { useSupabaseBuyerEmails as enableSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
enableSupabaseBuyerEmails();
/**
 * Recovery of the "transfer details" mail (fulfillment-resume) is for orders still awaiting the
 * transfer. An order paid before that mail went out gets the payment confirmation instead, never
 * the bank details for a transfer it no longer needs.
 * @see src/lib/orders/bank-transfer-service.ts, src/lib/orders/notice-state.ts
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { runTransferJob } from '@/lib/orders/bank-transfer-service';
import { sendOrderNotice } from '@/lib/orders/transfer-mail';
import { searchMessages, waitForEmail } from '../../helpers/mailpit';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

it('recovers the transfer details mail only for an order still awaiting payment @J231', async () => {
  const { data: product } = await db.from('products').insert({ name: 'W391 transfer', slug: `w391-transfer-${crypto.randomUUID()}`, price: 123, currency: 'PLN' }).select('id').single();
  const pid = product!.id;
  const paidEmail = `w391-paid-${crypto.randomUUID()}@example.com`;
  const awaitingEmail = `w391-awaiting-${crypto.randomUUID()}@example.com`;
  const base = { product_id: pid, amount: 12300, currency: 'PLN', payment_provider: 'bank_transfer', pricing_snapshot_version: 1, fulfillment_pending: false,
    payment_due_at: '2099-11-18T10:09:00Z', metadata: { access_on_placement: false, locale: 'pl' },
    transfer_details: { holder: 'Workshop Shop', account: 'PL61109010140000071219812874', title: 'Zamówienie 99' },
    // Lifecycle webhooks and the payment confirmation are not what this test is about.
    order_placed_notified_at: new Date().toISOString(), transfer_paid_mail_sent_at: new Date().toISOString() };
  try {
    const inserted = await db.from('payment_transactions').insert([
      { ...base, customer_email: paidEmail, status: 'completed' },
      { ...base, customer_email: awaitingEmail, status: 'awaiting_payment' },
    ]).select('id,customer_email');
    expect(inserted.error).toBeNull();
    const paid = inserted.data!.find(row => row.customer_email === paidEmail)!;
    const awaiting = inserted.data!.find(row => row.customer_email === awaitingEmail)!;

    await runTransferJob(db, 'fulfillment-resume');

    expect((await waitForEmail(awaitingEmail)).Subject).toBeTruthy();
    const rows = await db.from('payment_transactions').select('id,transfer_mail_sent_at').in('id', [paid.id, awaiting.id]);
    expect(rows.data!.find(row => row.id === awaiting.id)!.transfer_mail_sent_at).not.toBeNull();
    expect(rows.data!.find(row => row.id === paid.id)!.transfer_mail_sent_at).toBeNull();
    expect(await searchMessages(paidEmail)).toHaveLength(0);
    // The same rule holds for a direct send (e.g. the administrator's "send again").
    expect(await sendOrderNotice(db, paid.id, 'placed')).toEqual({ sent: false, outcome: 'skipped' });
  } finally {
    for (const email of [paidEmail, awaitingEmail]) {
      const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
      if (user) await db.auth.admin.deleteUser(user.id);
    }
    await db.from('payment_transactions').delete().eq('product_id', pid);
    await db.from('products').delete().eq('id', pid);
  }
});
