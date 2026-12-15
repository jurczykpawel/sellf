/** Buyer language comes from the event's own record (for a grant without an order: its license, else the buyer's own), then the shop default. */
import { z } from 'zod';
import { defaultLocale, type Locale } from '@/lib/locales';
import type { SupabaseClient } from '@supabase/supabase-js';

export const customerLocaleSchema = z.enum(['pl', 'en']);
export const buyerWebhookCustomerSchema = z.object({ locale: customerLocaleSchema }).catchall(z.unknown());
export interface BuyerWebhookCustomer { email: string | null; userId?: string | null; locale: Locale }

export async function resolveCustomerLocale(db: SupabaseClient, saved: unknown): Promise<Locale> {
  const parsed = customerLocaleSchema.safeParse(saved);
  if (parsed.success) return parsed.data;
  const { data, error } = await db.from('shop_config').select('custom_settings').maybeSingle();
  if (error) throw new Error('Shop language unavailable');
  const configured = customerLocaleSchema.safeParse(data?.custom_settings?.default_locale);
  return configured.success ? configured.data : defaultLocale;
}

/** The language saved with an order: its own metadata, else the checkout metadata of its subscription. */
export async function savedOrderLocale(db: SupabaseClient, order: { metadata?: unknown; subscription_id?: string | null } | null): Promise<Locale | undefined> {
  const own = customerLocaleSchema.safeParse((order?.metadata as Record<string, unknown> | null | undefined)?.locale);
  if (own.success) return own.data;
  if (!order?.subscription_id) return undefined;
  const { data: sub, error } = await db.from('subscriptions').select('metadata').eq('id', order.subscription_id).maybeSingle();
  if (error) throw new Error('Subscription language unavailable');
  const fromSubscription = customerLocaleSchema.safeParse(sub?.metadata?.locale);
  return fromSubscription.success ? fromSubscription.data : undefined;
}

export async function orderCustomerLocale(db: SupabaseClient, id: string): Promise<Locale> {
  const { data, error } = await db.from('payment_transactions').select('metadata,subscription_id').eq('id', id).maybeSingle();
  if (error) throw new Error('Order language unavailable');
  return resolveCustomerLocale(db, await savedOrderLocale(db, data));
}

/**
 * A grant without an order (manual, API): the language its license was issued in, so access.* and license.*
 * agree, else the buyer's own (latest order, then account; buyer_mail_locale).
 */
async function grantLocale(db: SupabaseClient, accessId: string, email: unknown): Promise<unknown> {
  const { data: license, error } = await db.from('issued_licenses').select('customer_locale').eq('access_grant_id', accessId)
    .not('customer_locale', 'is', null).order('issued_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error('Grant language unavailable');
  if (license?.customer_locale) return license.customer_locale;
  if (typeof email !== 'string') return undefined;
  const buyer = await db.rpc('buyer_mail_locale', { p_email: email });
  if (buyer.error) throw new Error('Buyer language unavailable');
  return buyer.data;
}

/** Used once before customization and signing, including committed SQL events. */
export async function withCustomerLocale(event: string, input: unknown, db: SupabaseClient): Promise<unknown> {
  if (!input || typeof input !== 'object' || !('customer' in input) || !input.customer || typeof input.customer !== 'object') return input;
  const data = input as Record<string, any>;
  let saved = data.customer.locale;
  // sourceOrders lists the newest order first; with several (repeat purchase) it still gives the language.
  const orderId = data.order?.orderId ?? data.payment?.id ?? data.license?.orderId ?? data.sourceOrder?.id ?? data.sourceOrders?.[0]?.id;
  if (typeof orderId === 'string') {
    saved = await orderCustomerLocale(db, orderId);
  } else if (event.startsWith('license.') && typeof data.license?.order === 'string') {
    const ref = data.license.order;
    const column = /^[0-9a-f-]{36}$/i.test(ref) ? 'id' : ref.startsWith('pi_') ? 'stripe_payment_intent_id' : ref.startsWith('cs_') ? 'session_id' : ref.startsWith('in_') ? 'stripe_invoice_id' : null;
    if (ref.startsWith('sub_')) {
      const { data: sub, error } = await db.from('subscriptions').select('metadata').eq('stripe_subscription_id', ref).maybeSingle();
      if (error) throw new Error('Subscription language unavailable');
      saved = sub?.metadata?.locale;
    } else if (column) {
      const { data: tx, error } = await db.from('payment_transactions').select('id').eq(column, ref).maybeSingle();
      if (error) throw new Error('License order language unavailable');
      saved = tx?.id ? await orderCustomerLocale(db, tx.id) : saved;
    }
  } else if (data.access?.subscriptionId) {
    const { data: sub, error } = await db.from('subscriptions').select('metadata').eq('id', data.access.subscriptionId).maybeSingle();
    if (error) throw new Error('Subscription language unavailable');
    saved = sub?.metadata?.locale;
  } else if (data.subscription?.stripeSubscriptionId) {
    const { data: sub, error } = await db.from('subscriptions').select('metadata').eq('stripe_subscription_id', data.subscription.stripeSubscriptionId).maybeSingle();
    if (error) throw new Error('Subscription language unavailable');
    saved = sub?.metadata?.locale;
  } else if (event.startsWith('access.') && typeof data.access?.id === 'string') {
    saved = saved ?? await grantLocale(db, data.access.id, data.customer.email);
  } else if (event === 'lead.captured' && data.leadId) {
    const { data: lead, error } = await db.from('lead_submissions').select('locale').eq('id', data.leadId).maybeSingle();
    if (error) throw new Error('Lead language unavailable');
    saved = lead?.locale;
  }
  return { ...data, customer: buyerWebhookCustomerSchema.parse({ ...data.customer, locale: await resolveCustomerLocale(db, saved) }) };
}
