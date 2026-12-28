import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
useSupabaseBuyerEmails();
/**
 * The first subscription mail thanks for the purchase (also to an existing account), names the
 * billing period and the next renewal date (QA4 AF-S5, AF-S6).
 * @see supabase/templates/confirmation.html, supabase/templates/magic-link.html, lib/events/mail.ts
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { purchaseEventMail } from '@/lib/events/mail';
import { deliverMagicLink } from '@/lib/auth/magic-link/deliver';
import { waitForEmail } from '../../helpers/mailpit';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const SIGNUP = ['Dziękujemy za rejestrację', 'Thank you for signing up', 'Otrzymaliśmy prośbę o zalogowanie', 'request to sign in'];

it.each(['pl', 'en'].flatMap(locale => [false, true].map(confirmed => ({ locale, confirmed }))))('subscription purchase mail: %j', async ({ locale, confirmed }) => {
  const email = `sub-purchase-${crypto.randomUUID()}@example.com`;
  const u = await db.auth.admin.createUser({ email, email_confirm: confirmed }); expect(u.error).toBeNull(); const uid = u.data.user!.id;
  const p = await db.from('products').insert({ slug: `sub-purchase-${crypto.randomUUID()}`, name: 'Monthly club', product_type: 'subscription', price: 20, recurring_price: 20, currency: 'PLN', billing_interval: 'month', billing_interval_count: 1 }).select('id').single(); expect(p.error).toBeNull(); const pid = p.data!.id;
  try {
    const s = await db.from('subscriptions').insert({ user_id: uid, product_id: pid, stripe_subscription_id: `sub_${crypto.randomUUID()}`, stripe_customer_id: `cus_${crypto.randomUUID()}`, status: 'active', current_period_start: '2026-11-29T10:00:00Z', current_period_end: '2026-12-29T10:00:00Z' }).select('id').single(); expect(s.error).toBeNull();
    const id = `in_${crypto.randomUUID().replaceAll('-', '')}`;
    expect((await db.from('payment_transactions').insert({ user_id: uid, product_id: pid, subscription_id: s.data!.id, stripe_invoice_id: id, session_id: id, amount: 2000, currency: 'PLN', status: 'completed', customer_email: email })).error).toBeNull();
    const data = await purchaseEventMail(email, pid, undefined, undefined, locale);
    expect(data.purchase_amount).toBe(locale === 'pl' ? '20,00 zł / mies. — następne odnowienie 29 gru 2026 (UTC)' : 'PLN 20.00 / month — next renewal Dec 29, 2026 (UTC)');
    expect(await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`, data: { ...data, locale } })).toEqual({ ok: true });
    const mail = await waitForEmail(email);
    expect(mail.Subject.replace(/ \([^()]*\)$/, "")).toBe(locale === 'pl' ? 'Dziękujemy za zakup: Monthly club' : 'Thank you for your purchase: Monthly club');
    expect(mail.HTML).toContain(locale === 'pl' ? 'Dziękujemy za zakup!' : 'Thank you for your purchase!');
    for (const phrase of SIGNUP) expect(mail.HTML, phrase).not.toContain(phrase);
  } finally {
    await db.from('payment_transactions').delete().eq('product_id', pid); await db.from('subscriptions').delete().eq('product_id', pid); await db.from('products').delete().eq('id', pid); await db.auth.admin.deleteUser(uid);
  }
});
