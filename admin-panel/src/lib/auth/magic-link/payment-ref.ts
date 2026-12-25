/**
 * The address behind a paid order named by the payment page (E3-B10). The page shows an anonymous
 * visitor only a masked address, so its post-payment link names the order (Checkout Session or
 * PaymentIntent id) and the server reads the buyer's address from the verified payment.
 * @see app/[locale]/p/[slug]/payment-status/page.tsx
 */
import 'server-only';

import { mapVerifiedPaymentToStatus, verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveCustomerLocale } from '@/lib/webhooks/customer-locale';
import { defaultLocale } from '@/lib/locales';
import type { Locale } from '@/lib/locales';
import { orderDeviceBinding } from './device-binding';
import { PAYMENT_REF_PATTERN } from './types';
// A refunded or disputed order never offers the link (mapVerifiedPaymentToStatus), so only a paid one is read.
const PAID_SESSION_STATES = ['paid'];

/** Buyer mail goes out in the language saved with the order (or the shop default), whoever opens its page. */
export async function buyerOrderLocale(verified: { metadata?: Record<string, unknown> }): Promise<Locale> {
  try {
    return await resolveCustomerLocale(createAdminClient(), verified.metadata?.locale);
  } catch (error) {
    console.error('[magic-link] Order language lookup failed:', error instanceof Error ? error.message : 'Unknown error');
    return defaultLocale;
  }
}

/** The buyer's address, order language and order device hash when the order is a paid guest purchase of this product (the page offers the link); otherwise null. */
export async function resolvePaymentRefBuyer(paymentRef: string, productSlug: string): Promise<{ email: string; locale: Locale; deviceBinding?: string } | null> {
  if (!PAYMENT_REF_PATTERN.test(paymentRef)) return null;
  try {
    const result = paymentRef.startsWith('pi_') ? await verifyPaymentIntent(paymentRef, null) : await verifyPaymentSession(paymentRef, null);
    // A cached intent also carries the checkout session id.
    const paid = !paymentRef.startsWith('pi_')
      ? result.status === 'complete' && PAID_SESSION_STATES.includes(result.payment_status ?? '')
      : result.status === 'succeeded' && (!result.payment_status || result.payment_status === 'paid');
    if (result.error || !paid || !result.customer_email) return null;
    if (mapVerifiedPaymentToStatus(result).paymentStatus !== 'magic_link_sent') return null;
    const productId = result.metadata?.product_id;
    if (typeof productId !== 'string') return null;
    const { data } = await createAdminClient().from('products').select('slug').eq('id', productId).maybeSingle();
    if (data?.slug !== productSlug) return null;
    const deviceBinding = orderDeviceBinding(result.metadata);
    return { email: result.customer_email, locale: await buyerOrderLocale(result), ...(deviceBinding ? { deviceBinding } : {}) };
  } catch (error) {
    console.error('[magic-link] Paid order lookup failed:', error instanceof Error ? error.message : 'Unknown error');
    return null;
  }
}
