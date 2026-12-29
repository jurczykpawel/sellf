/**
 * buildSubscriptionSessionConfig (Phase 2 — Subscriptions MVP)
 *
 * Pure unit tests. No Stripe / Supabase calls.
 */

import { describe, it, expect } from 'vitest';
import { buildSubscriptionSessionConfig } from '@/lib/stripe/subscription-checkout';
import type { ValidatedProduct } from '@/lib/services/product-validation';
import type { CheckoutConfig } from '@/lib/stripe/checkout-config';

const baseProduct: ValidatedProduct = {
  id: 'prod-123',
  slug: 'monthly-plan',
  name: 'Monthly Plan',
  description: 'Pełen dostęp',
  price: 0,
  currency: 'PLN',
  is_active: true,
  available_from: null,
  available_until: null,
  vat_rate: null,
  price_includes_vat: false,
  product_type: 'subscription',
  billing_interval: 'month',
  billing_interval_count: 1,
  recurring_price: 49.0,
  trial_days: null,
};

const baseConfig: CheckoutConfig = {
  tax_mode: 'stripe_tax',
  automatic_tax: { enabled: true },
  tax_id_collection: { enabled: false },
  billing_address_collection: 'auto',
  expires_hours: 24,
  collect_terms_of_service: false,
  paymentMethodMode: 'automatic',
  payment_method_types: [],
  sources: {
    automatic_tax: 'default',
    tax_id_collection: 'default',
    billing_address_collection: 'default',
    expires_hours: 'default',
    collect_terms: 'default',
    payment_methods: 'default',
  },
  envExists: {
    automatic_tax: false,
    tax_id_collection: false,
    billing_address_collection: false,
    expires_hours: false,
    collect_terms: false,
    payment_methods: false,
  },
};

describe('buildSubscriptionSessionConfig', () => {
  it.each(['pl', 'en'])('keeps %s for session and renewal fulfillment', locale => {
    expect(buildSubscriptionSessionConfig({ product: baseProduct, stripePriceId: 'price_test', returnUrl: 'https://shop.example/return', checkoutConfig: baseConfig, locale })).toMatchObject({ locale, metadata: { locale }, subscription_data: { metadata: { locale } } });
  });
  it('uses the durable Stripe Price id on the line item (no inline price_data)', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_test',
      stripePriceId: 'price_durable_xyz',
      returnUrl: 'https://shop.example/return',
      checkoutConfig: baseConfig,
    });

    expect(config.mode).toBe('subscription');
    expect(config.customer).toBe('cus_test');
    expect(config.ui_mode).toBe('embedded_page');

    const lineItem = (config.line_items as Array<Record<string, unknown>>)[0];
    expect(lineItem.price).toBe('price_durable_xyz');
    expect(lineItem.price_data).toBeUndefined();
    expect(lineItem.quantity).toBe(1);
  });

  it('disables Stripe Adaptive Pricing on the default embedded_page session', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_test',
      stripePriceId: 'price_durable_xyz',
      returnUrl: 'https://shop.example/return',
      checkoutConfig: baseConfig,
    });

    expect(config.ui_mode).toBe('embedded_page');
    expect(config.adaptive_pricing).toEqual({ enabled: false });
  });

  it('sends no adaptive_pricing for an Elements subscription session', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_test',
      stripePriceId: 'price_durable_xyz',
      returnUrl: 'https://shop.example/return',
      checkoutConfig: baseConfig,
      uiMode: 'elements',
    });

    expect(config.adaptive_pricing).toBeUndefined();
  });

  it('can build an Elements-compatible subscription Checkout Session', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_test',
      stripePriceId: 'price_durable_xyz',
      returnUrl: 'https://shop.example/return',
      checkoutConfig: baseConfig,
      uiMode: 'elements',
    });

    expect(config.ui_mode).toBe('elements');
    expect(config.mode).toBe('subscription');
    expect(config.redirect_on_completion).toBeUndefined();
  });

  it('allows guest Elements checkout without a pre-created customer', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      stripePriceId: 'price_durable_xyz',
      returnUrl: 'https://shop.example/return',
      checkoutConfig: baseConfig,
      uiMode: 'elements',
    });

    expect(config.ui_mode).toBe('elements');
    expect(config.mode).toBe('subscription');
    expect(config.customer).toBeUndefined();
    expect(config.customer_update).toBeUndefined();
  });

  it('throws when stripePriceId is missing', () => {
    expect(() =>
      buildSubscriptionSessionConfig({
        product: baseProduct,
        customerId: 'cus_x',
        stripePriceId: '',
        returnUrl: 'https://x.test/r',
        checkoutConfig: baseConfig,
      })
    ).toThrow();
  });

  it('omits trial_period_days when trial_days is null or 0', () => {
    const noTrial = buildSubscriptionSessionConfig({
      product: { ...baseProduct, trial_days: null },
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: baseConfig,
    });
    const zeroTrial = buildSubscriptionSessionConfig({
      product: { ...baseProduct, trial_days: 0 },
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: baseConfig,
    });

    expect((noTrial.subscription_data as Record<string, unknown>).trial_period_days).toBeUndefined();
    expect((zeroTrial.subscription_data as Record<string, unknown>).trial_period_days).toBeUndefined();
  });

  it('includes trial_period_days when trial_days > 0', () => {
    const config = buildSubscriptionSessionConfig({
      product: { ...baseProduct, trial_days: 14 },
      customerId: 'cus_trial',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: baseConfig,
    });

    expect((config.subscription_data as Record<string, unknown>).trial_period_days).toBe(14);
  });

  it('mirrors product / user metadata onto both session and subscription', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_meta',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      userId: 'user-uuid-9',
      checkoutConfig: baseConfig,
    });

    expect(config.metadata).toMatchObject({
      product_id: 'prod-123',
      product_slug: 'monthly-plan',
      product_type: 'subscription',
      user_id: 'user-uuid-9',
    });
    expect((config.subscription_data as Record<string, unknown>).metadata).toMatchObject({
      product_id: 'prod-123',
      product_slug: 'monthly-plan',
      user_id: 'user-uuid-9',
    });
  });

  it('uses null user_id metadata for guests', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_guest',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: baseConfig,
    });

    expect((config.metadata as Record<string, unknown>).user_id).toBeNull();
    expect(((config.subscription_data as Record<string, unknown>).metadata as Record<string, unknown>).user_id).toBeNull();
  });

  it('respects payment method config: automatic', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: { ...baseConfig, paymentMethodMode: 'automatic' },
    });
    expect(config.automatic_payment_methods).toBeUndefined();
    expect(config.allowed_payment_method_types).toBeUndefined();
  });

  it('respects payment method config: stripe preset', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: {
        ...baseConfig,
        paymentMethodMode: 'stripe_preset',
        stripePresetId: 'pmc_preset_123',
      },
    });
    expect(config.payment_method_configuration).toBe('pmc_preset_123');
    expect(config.automatic_payment_methods).toBeUndefined();
  });

  it('respects payment method config: explicit list', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: {
        ...baseConfig,
        paymentMethodMode: 'custom',
        payment_method_types: ['card', 'p24'],
      },
    });
    expect(config.allowed_payment_method_types).toEqual(['card', 'p24']);
  });

  it('attaches local tax_rate to the line item when provided', () => {
    const config = buildSubscriptionSessionConfig({
      product: { ...baseProduct, vat_rate: 23, price_includes_vat: false },
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: { ...baseConfig, tax_mode: 'local' },
      taxRateId: 'txr_abc',
    });
    const lineItem = (config.line_items as Array<Record<string, unknown>>)[0];
    expect(lineItem.tax_rates).toEqual(['txr_abc']);
  });

  it('collects a new subscription customer address for automatic tax even without tax ID collection', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct, customerId: 'cus_x', stripePriceId: 'price_test_fixture', returnUrl: 'https://x.test/r', uiMode: 'elements', instanceId: 'shop',
      checkoutConfig: { ...baseConfig, tax_mode: 'stripe_tax', automatic_tax: { enabled: true }, tax_id_collection: { enabled: false } },
    });
    expect(config.customer_update).toMatchObject({ address: 'auto' });
    expect(config.tax_id_collection).toEqual({ enabled: true });
  });

  it('updates just the embedded subscription address when tax ID collection is off', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct, customerId: 'cus_x', stripePriceId: 'price_test_fixture', returnUrl: 'https://x.test/r',
      uiMode: 'embedded_page', instanceId: 'shop', checkoutConfig: baseConfig,
    });
    expect(config.customer_update).toEqual({ address: 'auto' });
    expect(config.tax_id_collection).toEqual({ enabled: false });
  });

  it('sets customer_update fields when Stripe tax ID collection is enabled', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: {
        ...baseConfig,
        tax_id_collection: { enabled: true },
      },
    });

    expect(config.customer_update).toEqual({ address: 'auto', name: 'auto' });
  });

  it('omits customer_update for guest checkout even when Stripe tax ID collection is enabled', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: {
        ...baseConfig,
        tax_id_collection: { enabled: true },
      },
      uiMode: 'elements',
    });

    expect(config.customer).toBeUndefined();
    expect(config.customer_update).toBeUndefined();
  });

  it('throws when called on a one-time product', () => {
    expect(() =>
      buildSubscriptionSessionConfig({
        product: { ...baseProduct, product_type: 'one_time' },
        customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
        returnUrl: 'https://x.test/r',
        checkoutConfig: baseConfig,
      })
    ).toThrow();
  });

  it('throws when recurring fields are missing', () => {
    expect(() =>
      buildSubscriptionSessionConfig({
        product: { ...baseProduct, recurring_price: null },
        customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
        returnUrl: 'https://x.test/r',
        checkoutConfig: baseConfig,
      })
    ).toThrow();
  });

  it('emits consent_collection when collect_terms_of_service is true', () => {
    const config = buildSubscriptionSessionConfig({
      product: baseProduct,
      customerId: 'cus_x',
      stripePriceId: 'price_test_fixture',
      returnUrl: 'https://x.test/r',
      checkoutConfig: { ...baseConfig, collect_terms_of_service: true },
    });
    expect(config.consent_collection).toEqual({ terms_of_service: 'required' });
  });
});

it('retains the buyer language in a subscription checkout session', () => {
  const config = buildSubscriptionSessionConfig({ product: baseProduct, stripePriceId: 'price_durable_locale', returnUrl: 'https://shop.example/return?locale=pl', checkoutConfig: baseConfig, locale: 'pl' });
  expect(config.locale).toBe('pl');
});

it('pins the checkout attribution reference on the subscription so renewals keep the purchase source', () => {
  const config = buildSubscriptionSessionConfig({ product: baseProduct, stripePriceId: 'price_attr', returnUrl: 'https://x.test/r', checkoutConfig: baseConfig, attributionRef: 'f0f0f0f0-0000-4000-a000-000000000001' });
  expect((config.subscription_data as { metadata: Record<string, unknown> }).metadata.sf_attr_ref).toBe('f0f0f0f0-0000-4000-a000-000000000001');
  expect((config.metadata as Record<string, unknown>).sf_attr_ref).toBe('f0f0f0f0-0000-4000-a000-000000000001');
  const without = buildSubscriptionSessionConfig({ product: baseProduct, stripePriceId: 'price_attr', returnUrl: 'https://x.test/r', checkoutConfig: baseConfig });
  expect((without.subscription_data as { metadata: Record<string, unknown> }).metadata).not.toHaveProperty('sf_attr_ref');
});

describe('a buyer-chosen amount', () => {
  const chosen = { amount: 30, stripeProductId: 'prod_own' };
  const line = (product: object, config: object = {}) => (buildSubscriptionSessionConfig({ product: { ...baseProduct, ...product }, customPrice: chosen,
    returnUrl: 'https://shop.example/return', checkoutConfig: { ...baseConfig, ...config } } as never) as { line_items: unknown[]; automatic_tax: unknown });

  it('is priced inline on the product own Stripe Product, gross or net', () => {
    const price = { currency: 'pln', unit_amount: 3000, product: 'prod_own', recurring: { interval: 'month', interval_count: 1 } };
    expect(line({ currency: 'PLN', billing_interval: 'month', billing_interval_count: 1, price_includes_vat: true }).line_items)
      .toEqual([{ quantity: 1, price_data: { ...price, tax_behavior: 'inclusive' } }]);
    const net = line({ currency: 'PLN', billing_interval: 'month', billing_interval_count: 1, price_includes_vat: false }, { automatic_tax: { enabled: true } });
    expect(net.line_items).toEqual([{ quantity: 1, price_data: { ...price, tax_behavior: 'exclusive' } }]);
    expect(net.automatic_tax).toEqual({ enabled: true });
  });
});
