import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies } from './helpers/consent';

// PWYW subscriptions: a subscription product with allow_custom_price=true
// lets the buyer pick the monthly amount. It opens the same Stripe Checkout
// Session as a fixed price, with the chosen amount priced inline.

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

test.describe('PWYW subscriptions', () => {
  test.describe.configure({ mode: 'serial' });

  let productId: string;
  let productSlug: string;

  test.beforeAll(async () => {
    const slug = `pwyw-sub-${Date.now()}`;
    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: 'PWYW Subscription',
        slug,
        price: 5,
        currency: 'USD',
        is_active: true,
        product_type: 'subscription',
        billing_interval: 'month',
        billing_interval_count: 1,
        recurring_price: 5,
        allow_custom_price: true,
        custom_price_min: 1,
        show_price_presets: true,
        custom_price_presets: [3, 5, 10, 25],
      })
      .select('id, slug')
      .single();
    if (error || !data) throw error;
    productId = data.id;
    productSlug = data.slug;
  });

  test.afterAll(async () => {
    if (productId) await supabaseAdmin.from('products').delete().eq('id', productId);
  });

  test('a guest without an address gets a Checkout Session for the chosen amount @J46', async ({ request }) => {
    const response = await request.post('/api/create-payment-intent', { data: { productId, customAmount: 7.5 } });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.clientSecret).toMatch(/^cs_test_/);
    expect(body.checkoutSessionId).toMatch(/^cs_test_/);
    expect(body.trialDays).toBeNull();
  });

  test('a guest without ?email= sees the e-mail field and the payment methods @J46', async ({ page }) => {
    await acceptAllCookies(page);
    await page.goto(`/en/checkout/${productSlug}`);
    await expect(page.locator('#checkoutEmail')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('[data-checkout-session-id^="cs_test_"]')).toBeVisible({ timeout: 30000 });
    await expect(page.frameLocator('iframe[title="Secure payment input frame"]').first().locator('input[name="number"]')).toBeVisible({ timeout: 30000 });
  });

  test('rejects PWYW subscription request below custom_price_min', async ({ request }) => {
    const response = await request.post('/api/create-payment-intent', {
      data: {
        productId,
        email: `pwyw-sub-low-${Date.now()}@example.com`,
        customAmount: 0.5,
      },
    });
    expect(response.status()).toBe(400);
  });

  test('fixed-price subscription without allow_custom_price still rejects customAmount (regression)', async ({ request }) => {
    const { data: fixed } = await supabaseAdmin
      .from('products')
      .insert({
        name: 'Fixed Subscription',
        slug: `pwyw-sub-fixed-${Date.now()}`,
        price: 19.99,
        currency: 'USD',
        is_active: true,
        product_type: 'subscription',
        billing_interval: 'month',
        billing_interval_count: 1,
        recurring_price: 19.99,
        allow_custom_price: false,
      })
      .select('id')
      .single();
    if (!fixed?.id) throw new Error('failed to create fixed-price subscription fixture');
    try {
      const response = await request.post('/api/create-payment-intent', {
        data: {
          productId: fixed.id,
          email: `pwyw-sub-fixed-${Date.now()}@example.com`,
          customAmount: 10,
        },
      });
      expect(response.status()).toBe(400);
      const body = await response.json();
      expect(JSON.stringify(body)).toMatch(/custom amounts|custom amount|coupon|bump/i);
    } finally {
      await supabaseAdmin.from('products').delete().eq('id', fixed.id);
    }
  });
});
