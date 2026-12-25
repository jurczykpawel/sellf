/** A queued subscription license mail removed during a dispute comes back after the win (#153). */
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { handleInvoicePaid } from '@/app/api/webhooks/stripe/subscription-handlers';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import * as delivery from '@/lib/auth/magic-link/deliver';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import recordedSub from '../../fixtures/stripe/subscription_before_cancel.json';
import recordedInvoice from '../../fixtures/stripe/invoice_paid_cycle.json';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages, waitForEmail } from '../../helpers/mailpit';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, hasRateLimitSlot: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
useSupabaseBuyerEmails();

it('mails the subscription license once after a won dispute removed the queued mail', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const seed = randomUUID().replaceAll('-', ''), email = `sub-dispute-${seed}@example.com`, product = randomUUID();
  const seller = (await db.auth.admin.createUser({ email: `owner-${email}`, email_confirm: true })).data.user!.id;
  const buyer = (await db.auth.admin.createUser({ email, email_confirm: false })).data.user!.id;
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
  const sub = { ...recordedSub, id: `sub_${seed}`, status: 'active', metadata: { product_id: product, locale: 'en' },
    items: { ...recordedSub.items, data: [{ ...recordedSub.items.data[0], current_period_end: periodEnd }] } } as unknown as Stripe.Subscription;
  const invoice = { ...recordedInvoice.data.object, id: `in_${seed}`, payment_intent: `pi_${seed}`, customer_email: email,
    customer: sub.customer, amount_paid: 1100, currency: 'pln', payments: { data: [], has_more: false },
    parent: { ...recordedInvoice.data.object.parent, subscription_details: { ...recordedInvoice.data.object.parent.subscription_details, subscription: sub.id } } } as unknown as Stripe.Invoice;
  const created = Math.floor(Date.now() / 1000);
  const event = { id: `dp_${seed}`, charge: `ch_${seed}`, status: 'needs_response', created, amount: 1100, currency: 'pln', reason: 'fraudulent' } as Stripe.Dispute;
  const stripe = { subscriptions: { retrieve: async () => sub }, customers: { retrieve: async () => ({ email }) },
    checkout: { sessions: { list: async () => ({ data: [] }) } }, disputes: { list: async () => ({ data: [] }) },
    charges: { retrieve: async () => ({ payment_intent: `pi_${seed}`, amount_refunded: 0, created }) } } as unknown as Stripe;
  const apply = async (status: Stripe.Dispute.Status) => expect(await handleChargeDispute({ ...event, status }, db, stripe, status !== 'needs_response')).toMatchObject({ processed: true });
  const tick = async () => {
    await db.from('auth_mail_retries').update({ next_attempt_at: new Date(0).toISOString() }).eq('email', email).throwOnError();
    await runAuthMailRetries(db);
  };
  try {
    await storeSellerKey(db, { sellerId: seller, ...generateSellerKeypair(), custody: 'managed' });
    await db.from('products').insert({ id: product, name: 'Sub license', slug: `sub-${product}`, price: 0, currency: 'PLN', product_type: 'subscription',
      recurring_price: 11, billing_interval: 'month', billing_interval_count: 1, stripe_price_id: recordedSub.items.data[0].price.id,
      seller_id: seller, issue_license_on_purchase: true }).throwOnError();
    const refusal = vi.spyOn(delivery, 'deliverMagicLink').mockResolvedValue({ ok: false, code: 'send_failed' });
    try { expect(await handleInvoicePaid(invoice, db, db, stripe)).toMatchObject({ processed: true }); } finally { refusal.mockRestore(); }
    const license = (await db.from('issued_licenses').select('license_key,order_id').eq('product_id', product).single().throwOnError()).data;
    expect(license.order_id).toBe(invoice.id);
    await apply('needs_response');
    await tick();
    expect((await db.from('auth_mail_retries').select('id').eq('email', email).eq('kind', 'license')).data).toEqual([]);
    expect(await searchMessages(email)).toHaveLength(0);
    await apply('won');
    await apply('won');
    await tick();
    expect(await searchMessages(email)).toHaveLength(1);
    expect((await waitForEmail(email)).HTML).toContain(license.license_key);
  } finally {
    await db.from('auth_mail_retries').delete().eq('email', email);
    await db.from('payment_transactions').delete().eq('product_id', product);
    await db.from('subscriptions').delete().eq('product_id', product);
    await db.from('products').delete().eq('id', product);
    await db.auth.admin.deleteUser(buyer);
    await db.auth.admin.deleteUser(seller);
  }
});
