/**
 * Subscription checkout session builder.
 *
 * Pure helper that produces the Stripe Checkout session-create payload for
 * `mode: 'subscription'`. Both the on-site route (`api/create-payment-intent`)
 * and the service-layer path (`services/checkout.ts`) call this so the
 * subscription shape lives in exactly one place.
 *
 * Subscriptions intentionally bypass coupons / bumps in MVP
 * (recurring discounts use Stripe coupons via `discounts` in Phase 4+).
 *
 * @see https://docs.stripe.com/api/checkout/sessions/create
 */

import type { ValidatedProduct } from '@/lib/services/product-validation';
import type { CheckoutConfig } from '@/lib/stripe/checkout-config';
import { applyAdaptivePricingOff } from '@/lib/stripe/adaptive-pricing';
import { applyTosConsent } from '@/lib/stripe/tos-consent';
import { STRIPE_INSTANCE_METADATA_KEY } from '@/lib/stripe/instance-marker';
import { toMinorUnits } from '@/lib/currency/minor-units';

export interface SubscriptionSessionInput {
  product: ValidatedProduct;
  customerId?: string;
  /**
   * durable Stripe Price id pre-created via getOrCreateStripePriceForProduct.
   * The webhook handler verifies sub.items.data[0].price.id matches this exact id
   * (persisted on products.stripe_price_id) to prove product identity.
   */
  stripePriceId?: string;
  /**
   * The amount a "pay what you want" buyer chose (major units), priced inline on the product's Stripe
   * Product, so no Price piles up per amount. Given instead of `stripePriceId`.
   */
  customPrice?: { amount: number; stripeProductId: string };
  returnUrl: string;
  locale?: string;
  email?: string;
  userId?: string;
  checkoutConfig: CheckoutConfig;
  taxRateId?: string;
  uiMode?: 'embedded_page' | 'elements';
  /** Purchase attribution reference (@see lib/attribution/store.ts); pinned on the subscription. */
  attributionRef?: string;
  /** Installation marker (@see lib/stripe/instance-marker.ts), pinned on the session and the subscription. */
  instanceId: string;
}

export function buildSubscriptionSessionConfig(
  input: SubscriptionSessionInput
): Record<string, unknown> {
  const { product, customerId, stripePriceId, customPrice, returnUrl, email, userId, checkoutConfig, taxRateId } = input;
  const uiMode = input.uiMode ?? 'embedded_page';

  if (product.product_type !== 'subscription') {
    throw new Error('buildSubscriptionSessionConfig: product is not a subscription');
  }
  if (!product.recurring_price || !product.billing_interval || !product.billing_interval_count) {
    throw new Error('buildSubscriptionSessionConfig: missing recurring fields');
  }
  if (!stripePriceId && !customPrice) {
    throw new Error('buildSubscriptionSessionConfig: stripePriceId or customPrice is required');
  }
  const price = customPrice
    ? {
        price_data: {
          currency: product.currency.toLowerCase(),
          unit_amount: toMinorUnits(customPrice.amount, product.currency),
          tax_behavior: product.price_includes_vat ? 'inclusive' : 'exclusive',
          recurring: { interval: product.billing_interval, interval_count: product.billing_interval_count },
          product: customPrice.stripeProductId,
        },
      }
    // use the persisted Stripe Price id (durable binding) instead
    // of inline price_data, so subscription items have a verifiable price.id.
    : { price: stripePriceId };

  const collectTaxId = checkoutConfig.tax_id_collection.enabled || (uiMode === 'elements' && checkoutConfig.automatic_tax.enabled);
  const sessionConfig: Record<string, unknown> = {
    ui_mode: uiMode,
    mode: 'subscription' as const,
    ...(customerId ? { customer: customerId } : {}),
    line_items: [
      {
        ...price,
        ...(taxRateId && { tax_rates: [taxRateId] }),
        quantity: 1,
      },
    ],
    return_url: returnUrl,
    ...(input.locale === 'en' || input.locale === 'pl' ? { locale: input.locale } : {}),
    ...(uiMode === 'embedded_page' ? { redirect_on_completion: 'always' as const } : {}),
    metadata: {
      product_id: product.id,
      product_slug: product.slug,
      ...(input.locale === 'pl' || input.locale === 'en' ? { locale: input.locale } : {}),
      product_type: 'subscription',
      // Read back when the buyer pays: a session opened without an address is checked again then.
      ...(product.trial_days && product.trial_days > 0 ? { trial_days: String(product.trial_days) } : {}),
      ...(input.attributionRef ? { sf_attr_ref: input.attributionRef } : {}),
      user_id: userId || null,
      [STRIPE_INSTANCE_METADATA_KEY]: input.instanceId,
    },
    subscription_data: {
      metadata: {
        product_id: product.id,
        product_slug: product.slug,
        ...(input.locale === 'pl' || input.locale === 'en' ? { locale: input.locale } : {}),
        user_id: userId || null,
        ...(input.attributionRef ? { sf_attr_ref: input.attributionRef } : {}),
        [STRIPE_INSTANCE_METADATA_KEY]: input.instanceId,
      },
      ...(product.trial_days && product.trial_days > 0
        ? { trial_period_days: product.trial_days }
        : {}),
    },
    expires_at: Math.floor(Date.now() / 1000) + checkoutConfig.expires_hours * 60 * 60,
    automatic_tax: checkoutConfig.automatic_tax,
    tax_id_collection: { enabled: collectTaxId },
    billing_address_collection: checkoutConfig.billing_address_collection,
    ...(customerId && (collectTaxId || checkoutConfig.automatic_tax.enabled) && {
      customer_update: { address: 'auto', ...(collectTaxId && { name: 'auto' }) },
    }),
  };

  // Stripe rejects customer_email when `customer` is set — Stripe pulls the email from the customer.
  // The email arg is forwarded to getOrCreateStripeCustomer upstream, so it's already on the customer record.
  void email;

  if (checkoutConfig.paymentMethodMode === 'automatic') {
    // Checkout Sessions use Stripe Dynamic Payment Methods by default.
    // Passing automatic_payment_methods is only valid for PaymentIntents.
  } else if (
    checkoutConfig.paymentMethodMode === 'stripe_preset' &&
    checkoutConfig.stripePresetId
  ) {
    sessionConfig.payment_method_configuration = checkoutConfig.stripePresetId;
  } else {
    sessionConfig.allowed_payment_method_types = [...checkoutConfig.payment_method_types];
  }

  // ToS consent: storefront subscription uses ui_mode 'elements' (Sellf renders
  // its own TermsCheckbox, no consent_collection); a Stripe-rendered subscription
  // (embedded_page) keeps Stripe consent. applyTosConsent encodes this.
  applyTosConsent(sessionConfig, checkoutConfig);
  // Embedded price stays in the product currency (no Stripe-side conversion).
  applyAdaptivePricingOff(sessionConfig);

  return sessionConfig;
}
