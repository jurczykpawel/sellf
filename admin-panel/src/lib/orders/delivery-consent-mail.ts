/**
 * The mail that confirms the consent to immediate delivery, once per order. It rides in the license mail
 * when one goes out; otherwise (also with buyer mails off) it is a mail of its own.
 * @see docs/agents/features/magic-link-and-buyer-emails.md
 */
import 'server-only';

import { readBuyerEmailPolicy } from '@/lib/auth/magic-link/buyer-email-policy';
import { orderDeviceBinding } from '@/lib/auth/magic-link/device-binding';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import { formatTransferDeadline } from '@/lib/orders/transfer-format';
import type { DeliveryConsentRecord } from '@/lib/orders/delivery-consent-server';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface ConsentOrder { id: string; customer_email: string | null; metadata?: unknown; delivery_consent?: unknown }
type ConsentData = Record<string, unknown>;

function requiredConsent(order: ConsentOrder) {
  const record = order.delivery_consent as DeliveryConsentRecord | null | undefined;
  return record?.required ? record : null;
}

export function consentMailData(record: Extract<DeliveryConsentRecord, { required: true }>): { locale: 'pl' | 'en'; products: string; data: ConsentData } {
  const locale = record.locale === 'pl' ? 'pl' : 'en';
  const base = getSellfBaseUrl();
  return {
    locale,
    products: record.items.flatMap(item => item.productNames).join(', ').slice(0, 500),
    data: {
      at: formatTransferDeadline(record.acceptedAt, locale),
      items: record.items.map(item => ({ text: item.text, products: item.productNames.join(', ') })),
      terms_url: `${base}/${locale}/terms`,
      privacy_url: `${base}/${locale}/privacy`,
    },
  };
}

/** True for the one caller that may mail this order's confirmation. */
export async function claimConsentMail(db: SupabaseClient, orderId: string): Promise<boolean> {
  const { data, error } = await db.from('payment_transactions').update({ delivery_consent_mailed_at: new Date().toISOString() })
    .eq('id', orderId).is('delivery_consent_mailed_at', null).select('id');
  if (error) throw new Error('Consent mail state unavailable');
  return !!data?.length;
}

async function releaseConsentMail(db: SupabaseClient, orderId: string): Promise<void> {
  const { error } = await db.from('payment_transactions').update({ delivery_consent_mailed_at: null }).eq('id', orderId);
  if (error) console.error('[consent-mail] Claim release failed:', error.code);
}

/**
 * `purchaseMail` is the mail that goes out anyway (the license keys): it is always called, with the consent
 * to include when it takes it. Throws when the confirmation was neither sent nor queued, so the payment
 * processing runs again.
 */
export async function mailDeliveryConsent(
  db: SupabaseClient, order: ConsentOrder,
  purchaseMail?: (extra: { delivery_consent?: ConsentData }) => Promise<string | undefined>,
): Promise<void> {
  const record = requiredConsent(order);
  const email = order.customer_email;
  if (!record || !email || !await claimConsentMail(db, order.id)) {
    await purchaseMail?.({});
    return;
  }
  const mail = consentMailData(record);
  try {
    if (purchaseMail && await readBuyerEmailPolicy() === true) {
      if (await purchaseMail({ delivery_consent: mail.data }) === 'failed') throw new Error('Consent mail not sent');
      return;
    }
    await purchaseMail?.({});
    const product = await db.from('payment_transactions').select('products(slug)').eq('id', order.id).single();
    const slug = (product.data as unknown as { products: { slug: string } | null } | null)?.products?.slug;
    if (!slug) throw new Error('Order product unavailable');
    const redirect = new URL(buildPostCheckoutMagicLinkRedirect({ origin: getSellfBaseUrl(), productSlug: slug, locale: mail.locale, sessionId: undefined, paymentIntentId: undefined }));
    // Its own queue entry: an earlier purchase of this product does not count as this mail.
    redirect.searchParams.set('mail_id', `consent-${order.id}`);
    const result = await sendTrustedMagicLink({
      email, redirectTo: redirect.toString(), orderMail: true, retry: 'post_checkout',
      deviceBinding: orderDeviceBinding(order.metadata as Record<string, unknown> | null),
      data: { locale: mail.locale, purchase_product: mail.products, delivery_consent: mail.data as never },
    });
    if (!result.ok && !result.queued && !result.deliveryUnknown) throw new Error('Consent mail not sent');
  } catch (error) {
    await releaseConsentMail(db, order.id);
    throw error;
  }
}
