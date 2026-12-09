/**
 * The address behind a paid order named by the payment page (E3-B10). The page shows an anonymous
 * visitor only a masked address, so its post-payment link names the order (Checkout Session or
 * PaymentIntent id) and the server reads the buyer's address from the verified payment.
 * @see app/[locale]/p/[slug]/payment-status/page.tsx
 */
import 'server-only';

import { mapVerifiedPaymentToStatus, verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { createAdminClient } from '@/lib/supabase/admin';
import { PAYMENT_REF_PATTERN } from './types';
// A refunded or disputed order never offers the link (mapVerifiedPaymentToStatus), so only a paid one is read.
const PAID_SESSION_STATES = ['paid'];

/** The buyer's address when the order is a paid guest purchase of this product (the page offers the link); otherwise null. */
export async function resolvePaymentRefEmail(paymentRef: string, productSlug: string): Promise<string | null> {
  if (!PAYMENT_REF_PATTERN.test(paymentRef)) return null;
  try {
    const result = paymentRef.startsWith('pi_') ? await verifyPaymentIntent(paymentRef, null) : await verifyPaymentSession(paymentRef, null);
    const paid = 'session_id' in result
      ? result.status === 'complete' && PAID_SESSION_STATES.includes(result.payment_status ?? '')
      : result.status === 'succeeded';
    if (result.error || !paid || !result.customer_email) return null;
    if (mapVerifiedPaymentToStatus(result).paymentStatus !== 'magic_link_sent') return null;
    const productId = result.metadata?.product_id;
    if (typeof productId !== 'string') return null;
    const { data } = await createAdminClient().from('products').select('slug').eq('id', productId).maybeSingle();
    return data?.slug === productSlug ? result.customer_email : null;
  } catch (error) {
    console.error('[magic-link] Paid order lookup failed:', error instanceof Error ? error.message : 'Unknown error');
    return null;
  }
}
