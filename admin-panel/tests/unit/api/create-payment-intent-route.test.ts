import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limiting';

/**
 * Behavioural tests for POST /api/create-payment-intent (one-time path).
 * Supabase, Stripe and config lookups are mocked; pricing runs for real.
 */

vi.mock('@/lib/services/free-access-events', () => ({ emitFreeAccessLead: mocks.emitFreeAccessLead }));

const PRODUCT = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'course',
  name: 'Course',
  description: null,
  price: 100,
  currency: 'PLN',
  is_active: true,
  product_type: 'one_time',
  allow_custom_price: false,
  custom_price_min: null,
  vat_rate: 23,
  price_includes_vat: true,
  vat_exempt: false,
  custom_checkout_fields: [],
  checkout_template: null,
  issue_license_on_purchase: false,
};

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  emitFreeAccessLead: vi.fn(),
  userRpc: vi.fn(),
  adminRpc: vi.fn(),
  adminInserts: [] as Array<{ table: string; value: unknown }>,
  getOrCreateStripeCustomer: vi.fn(),
  sessionsCreate: vi.fn(),
  piUpdate: vi.fn(),
  piRetrieve: vi.fn(),
  subscriptionUpdate: vi.fn(),
  sessionsRetrieve: vi.fn(),
  sessionsExpire: vi.fn(),
  subscriptionRetrieve: vi.fn(),
  subscriptionCancel: vi.fn(),
  invoiceRetrieve: vi.fn(),
  voidInvoice: vi.fn(),
  writes: vi.fn(),
  invoicePayments: vi.fn(),
  sessionsUpdate: vi.fn(),
  verifyBinding: vi.fn(() => false),
  pendingInsertError: null as { message: string } | null,
  pendingInsertThrows: false,
  productOverride: {} as Record<string, unknown>,
  managedEnabled: true,
  bundleEvent: false,
  paymentConfig: null as Record<string, unknown> | null,
  existingAccess: false,
  pendingTransactionId: null as string | null,
  drift: false,
  bumpRows: null as Array<Record<string, unknown>> | null,
}));

/** The orders `place_order` saved, newest first: what the database answers for the account's pending sessions. */
const savedOrders = () => mocks.adminRpc.mock.calls.filter(([name]) => name === 'place_order')
  .map(([, args]) => ({ id: 'tx-1', session_id: (args as { p_order: { session_id: string } }).p_order.session_id })).reverse();

function adminQuery(table: string) {
  const q: Record<string, unknown> = {};
  const self = () => q;
  let inserting = false;
  const saved = () => table === 'payment_transactions' && !inserting ? savedOrders() : [];
  Object.assign(q, {
    select: self,
    eq: self,
    is: self,
    in: self,
    limit: self,
    like: self,
    order: self,
    single: async () =>
      table === 'shop_config' ? { data: { managed_payments_enabled: mocks.managedEnabled }, error: null } :
      table === 'products'
        ? { data: { ...PRODUCT, ...mocks.productOverride }, error: null }
        : table === 'payment_method_config'
          ? { data: mocks.paymentConfig, error: null }
          : { data: null, error: { code: 'PGRST116' } },
    maybeSingle: async () => ({
      data: table === 'user_product_access' && mocks.existingAccess ? { access_expires_at: null }
        : table === 'payment_transactions' && mocks.pendingTransactionId ? { id: mocks.pendingTransactionId } : null,
      error: null,
    }),
    insert: (value: unknown) => {
      if (table === 'payment_transactions' && mocks.pendingInsertThrows) throw new Error('insert threw');
      mocks.adminInserts.push({ table, value });
      inserting = true;
      return q;
    },
    delete: () => { mocks.writes(table); return q; },
    update: () => { mocks.writes(table); return q; },
    then: (resolve: (v: unknown) => void) =>
      resolve({
        data: table === 'bundle_items' ? (mocks.bundleEvent ? [{ component_product_id: 'event' }] : []) : table === 'products' && !inserting ? mocks.bumpRows
          : table === 'payment_transactions' && !inserting ? saved() : null,
        count: saved().length,
        error: inserting && table === 'payment_transactions' ? mocks.pendingInsertError : null,
      }),
  });
  return q;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.userRpc, from: adminQuery })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ from: adminQuery, rpc: mocks.adminRpc })),
}));

// The holds themselves are tested on the real database in tests/unit/holds.
vi.mock('@/lib/checkout/holds', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/checkout/holds')>(),
  holdCheckout: vi.fn(async () => ({ ok: true, limited: false })),
}));
vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
  checkRateLimitForIdentifier: vi.fn().mockResolvedValue(true),
  hasRateLimitSlot: vi.fn().mockResolvedValue(true),
  getRateLimitIdentifier: vi.fn().mockResolvedValue('ip:203.0.113.9'),
}));
vi.mock('@/lib/telemetry/identity', () => ({ readInstanceId: vi.fn(async () => 'route-test-installation') }));

vi.mock('@/lib/services/product-validation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/services/product-validation')>();
  return {
    ...actual,
    ProductValidationService: class extends actual.ProductValidationService {
      static validateEmail = vi.fn().mockResolvedValue(true);
    },
  };
});

vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: vi.fn(async () => ({
    paymentIntents: { update: mocks.piUpdate, retrieve: mocks.piRetrieve },
    subscriptions: { update: mocks.subscriptionUpdate, retrieve: mocks.subscriptionRetrieve, cancel: mocks.subscriptionCancel },
    invoices: { retrieve: mocks.invoiceRetrieve, voidInvoice: mocks.voidInvoice },
    invoicePayments: { list: mocks.invoicePayments },
    checkout: {
      sessions: {
        create: mocks.sessionsCreate,
        retrieve: mocks.sessionsRetrieve,
        expire: mocks.sessionsExpire,
        update: mocks.sessionsUpdate,
      },
    },
  })),
}));

vi.mock('@/lib/stripe/checkout-config', () => ({
  getCheckoutConfig: vi.fn().mockResolvedValue({
    tax_mode: 'local',
    automatic_tax: { enabled: false },
    tax_id_collection: { enabled: false },
    billing_address_collection: 'auto',
    expires_hours: 24,
  }),
}));

vi.mock('@/lib/stripe/customer', () => ({
  getOrCreateStripeCustomer: mocks.getOrCreateStripeCustomer,
}));

vi.mock('@/lib/stripe/tax-rate-manager', () => ({
  getOrCreateStripeTaxRate: vi.fn().mockResolvedValue(undefined),
  resolveLocalSubscriptionTaxRateId: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/security/checkout-binding', () => ({
  signCheckoutBinding: vi.fn(() => 'binding'),
  verifyCheckoutBinding: mocks.verifyBinding,
  boundCheckoutSessionId: (secret: unknown, token: unknown, owner: { userId: string | null; productId: string }) => {
    const id = typeof secret === 'string' ? secret.split('_secret_')[0] : '';
    return id.startsWith('cs_') && typeof token === 'string' && mocks.verifyBinding(token, { stripeObjectId: id, ...owner }) ? id : null;
  },
}));

vi.mock('@/lib/license-keys/lookup', () => ({ findIssuedLicense: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/services/checkout-line-items', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/services/checkout-line-items')>();
  return { ...actual, buildCheckoutLineSpecs: (params: Parameters<typeof actual.buildCheckoutLineSpecs>[0]) => {
    const result = actual.buildCheckoutLineSpecs(params);
    if (mocks.drift) result.specs[0].unitAmountMinor++;
    return result;
  }};
});

vi.mock('@/lib/stripe/product-price', () => ({ getOrCreateStripePriceForProduct: vi.fn().mockResolvedValue('price_sub') }));
vi.mock('@/lib/stripe/ensure-product', () => ({ ensureStripeProduct: vi.fn().mockResolvedValue('prod_sub') }));

import { holdCheckout } from '@/lib/checkout/holds';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import * as placement from '@/lib/orders/place-order';
import { CheckoutService } from '@/lib/services/checkout';
import { POST } from '@/app/api/create-payment-intent/route';
import { getOrCreateStripeTaxRate } from '@/lib/stripe/tax-rate-manager';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/create-payment-intent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ productId: PRODUCT.id, ...body }),
  });
}

const SIGNED_IN = { id: 'user-1', email: 'account@example.com' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.adminInserts.length = 0;
  mocks.pendingInsertError = null;
  mocks.pendingInsertThrows = false;
  mocks.productOverride = {};
  mocks.existingAccess = false;
  mocks.bumpRows = null;
  mocks.drift = false;
  mocks.verifyBinding.mockReturnValue(false);
  mocks.adminRpc.mockImplementation(async (name: string) => {
    if (name === 'place_order') {
      if (mocks.pendingInsertThrows) throw new Error('insert threw');
      return { data: { success: true, transaction_id: 'tx-1', order_number: 1001, amount: 10000 }, error: mocks.pendingInsertError };
    }
    if (name === 'set_payment_order_details') return { data: 1, error: null };
    return { data: { valid: false, error: 'Invalid coupon' }, error: null };
  });
  mocks.sessionsCreate.mockResolvedValue({ id: 'cs_test_1', client_secret: 'cs_test_1_secret_x' });
});

describe('POST /api/create-payment-intent — buyer email', () => {
  it('checks coupons against the account email for a signed-in buyer', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });

    await POST(makeRequest({ email: 'someone-else@example.com', couponCode: 'vip' }));

    const verifyCall = mocks.adminRpc.mock.calls.find(([name]) => name === 'verify_coupon');
    expect(verifyCall?.[1]).toMatchObject({ customer_email_param: 'account@example.com' });
  });

  it('puts the account email on the checkout session for a signed-in buyer', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });

    const res = await POST(makeRequest({ email: 'someone-else@example.com' }));

    expect(res.status).toBe(200);
    const params = mocks.sessionsCreate.mock.calls[0][0];
    expect(params.customer_email).toBe('account@example.com');
    expect(params.metadata.email).toBe('account@example.com');
  });

  it.each([
    ['Zażółć', "O'Brien-Żółć", 'Zażółć', "O'Brien-Żółć"],
    ['  Jan\u0000\n ', 'x'.repeat(600), 'Jan', 'x'.repeat(100)],
  ])('puts the buyer name on the session by the order form rule (%#)', async (firstName, lastName, first, last) => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });

    await POST(makeRequest({ email: 'guest@example.com', firstName, lastName }));

    expect(mocks.sessionsCreate.mock.calls[0][0].metadata).toMatchObject({ first_name: first, last_name: last });
  });

  it('uses the form email for a guest', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });

    await POST(makeRequest({ email: 'guest@example.com', couponCode: 'vip' }));

    const verifyCall = mocks.adminRpc.mock.calls.find(([name]) => name === 'verify_coupon');
    expect(verifyCall?.[1]).toMatchObject({ customer_email_param: 'guest@example.com' });
  });
});

describe('POST /api/create-payment-intent — full-discount coupon', () => {
  const FULL_DISCOUNT = {
    valid: true,
    id: 'coupon-1',
    code: 'FREE100',
    discount_type: 'percentage',
    discount_value: 100,
    exclude_order_bumps: false,
  };

  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    mocks.adminRpc.mockImplementation(async (name: string) =>
      name === 'verify_coupon' ? { data: FULL_DISCOUNT, error: null } : { data: name === 'grant_free_for_user' ? true : null, error: null },
    );
  });

  function adminRpcNames() {
    return mocks.adminRpc.mock.calls.map(([name]) => name);
  }

  it.each([true, false])('waits before granting free access (remembered: %s)', async remembered => {
    mocks.userRpc.mockResolvedValue({ data: [], error: null });
    mocks.verifyBinding.mockReturnValue(true);
    const pair = { clientSecret: 'cs_test_open_secret_value', bindingToken: 'binding' };
    mocks.sessionsRetrieve.mockResolvedValue({ status: 'complete', payment_status: 'unpaid',
      payment_intent: { id: 'pi_1', status: 'processing' }, metadata: { product_id: PRODUCT.id, user_id: SIGNED_IN.id } });
    const res = await POST(makeRequest({ couponCode: 'free100', ...(remembered ? { ownSession: pair } : pair) }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_PENDING' });
    expect(adminRpcNames()).not.toContain('grant_free_for_user');
  });

  it('grants for the signed-in buyer with the coupon code', async () => {
    mocks.userRpc.mockResolvedValue({ data: [], error: null });

    const res = await POST(makeRequest({ couponCode: 'free100', locale: 'pl' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ freeAccess: true });
    expect(mocks.emitFreeAccessLead).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ locale: 'pl' }));
    expect(mocks.adminRpc).toHaveBeenCalledWith('grant_free_for_user', {
      p_user_id: SIGNED_IN.id,
      product_slug_param: PRODUCT.slug,
      coupon_code_param: 'FREE100',
      p_request_id: null,
    });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('refuses a full-discount coupon on a product the buyer already owns, granting no add-ons @J44', async () => {
    const BUMP_ID = '22222222-2222-4222-8222-222222222222';
    mocks.existingAccess = true;
    mocks.productOverride = { allow_repeat_purchase: true };
    mocks.bumpRows = [{ ...PRODUCT, id: BUMP_ID, slug: 'addon', name: 'Add-on' }];
    mocks.adminRpc.mockImplementation(async (name: string) =>
      name === 'verify_coupon' ? { data: FULL_DISCOUNT, error: null }
        : name === 'get_product_order_bumps' ? { data: [{ bump_product_id: BUMP_ID, bump_currency: PRODUCT.currency, bump_price: 30, bump_id: 'ob-1', bump_access_duration: null }], error: null }
          : { data: null, error: null },
    );
    mocks.userRpc.mockResolvedValue({ data: true, error: null });

    const res = await POST(makeRequest({ couponCode: 'free100', bumpProductIds: [BUMP_ID] }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.freeAccess).toBeUndefined();
    expect(body.code).toBe('COUPON_OWNED_PRODUCT');
    expect(adminRpcNames()).not.toContain('grant_product_and_bundle_components');
    expect(adminRpcNames()).not.toContain('grant_free_for_user');
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('reports failure and records no redemption when the grant is refused', async () => {
    mocks.adminRpc.mockImplementation(async (name: string) =>
      name === 'verify_coupon' ? { data: FULL_DISCOUNT, error: null } : { data: name === 'grant_free_for_user' ? false : null, error: null });

    const res = await POST(makeRequest({ couponCode: 'free100' }));

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await res.json()).freeAccess).toBeUndefined();
    expect(mocks.adminInserts.filter((w) => w.table === 'coupon_redemptions')).toEqual([]);
    expect(adminRpcNames()).not.toContain('increment_coupon_usage');
  });
});

describe('POST /api/create-payment-intent — pending row', () => {
  it.each(['returned error', 'thrown exception'])('stops the payment and expires the session on pending insert %s', async (failure) => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.pendingInsertError = failure === 'returned error' ? { message: 'insert failed' } : null;
    mocks.pendingInsertThrows = failure === 'thrown exception';
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValue({
      id: 'cs_test_1',
      status: 'open',
      payment_intent: null,
      metadata: { product_id: PRODUCT.id },
    });
    mocks.sessionsExpire.mockResolvedValue({});

    const res = await POST(makeRequest({ email: 'guest@example.com' }));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.clientSecret).toBeUndefined();
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_1');
  });

  it('returns the client secret when the pending row is saved', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });

    const res = await POST(makeRequest({ email: 'guest@example.com' }));

    expect(res.status).toBe(200);
    expect((await res.json()).clientSecret).toBe('cs_test_1_secret_x');
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it('marks the Checkout Session and its PaymentIntent with this installation', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(makeRequest({ email: 'guest@example.com' }))).status).toBe(200);
    const sellf_instance = await getStripeInstanceId();
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ sellf_instance }),
      payment_intent_data: expect.objectContaining({ metadata: expect.objectContaining({ sellf_instance }) }),
    }));
  });

  it('marks a subscription Checkout Session and its subscription', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    mocks.getOrCreateStripeCustomer.mockResolvedValue('cus_sub');
    mocks.productOverride = { product_type: 'subscription', billing_interval: 'month', billing_interval_count: 1, recurring_price: 10, stripe_price_id: 'price_sub' };
    vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ ...(await getCheckoutConfig()), paymentMethodMode: 'automatic' });
    expect((await POST(makeRequest({}))).status).toBe(200);
    const sellf_instance = await getStripeInstanceId();
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ sellf_instance }),
      subscription_data: expect.objectContaining({ metadata: expect.objectContaining({ sellf_instance }) }),
    }));
  });
});

describe('POST /api/create-payment-intent — sale window', () => {
  const HOUR = 3600_000;
  const NOW = Date.parse('2026-10-22T12:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ['one_time', 'ended', { available_until: new Date(NOW - HOUR).toISOString() }],
    ['one_time', 'not started', { available_from: new Date(NOW + HOUR).toISOString() }],
    ['subscription', 'ended', { available_until: new Date(NOW - HOUR).toISOString() }],
  ])('refuses a %s product whose sale window has %s', async (product_type, _label, window) => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = { product_type, ...window };

    const res = await POST(makeRequest({ email: 'guest@example.com' }));

    expect(res.status).toBe(404);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('allows a product inside its sale window', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = { available_until: new Date(NOW + HOUR).toISOString() };

    const res = await POST(makeRequest({ email: 'guest@example.com' }));

    expect(res.status).toBe(200);
  });
});

describe('order placement', () => {
  it('uses the direct product mode regardless of buyer fields', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = { sales_mode: 'direct' };
    const response = await POST(makeRequest({ email: 'guest@example.com', sales_mode: 'managed', stripe_tax_code: 'txcd_20060158' }));
    expect(response.status).toBe(200);
    const [session] = mocks.sessionsCreate.mock.calls[0];
    expect(session).not.toHaveProperty('managed_payments');
    expect(JSON.stringify([session, mocks.adminRpc.mock.calls])).not.toMatch(/managed|txcd_20060158/);
  });

  it('stores the builder snapshot and order context through the RPC', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(makeRequest({ email: 'guest@example.com' }))).status).toBe(200);
    expect(mocks.adminRpc).toHaveBeenCalledWith('place_order', {
      p_order: expect.objectContaining({ payment_provider: 'stripe', session_id: 'cs_test_1', customer_email: 'guest@example.com', coupon_id: null, custom_field_values: {}, metadata: expect.objectContaining({ bump_product_ids_full: [] }) }),
      p_lines: [expect.objectContaining({ product_id: PRODUCT.id, discounted_total: 100, total_price: 100, quantity: 1 })],
    });
    expect(mocks.adminInserts.filter(w => w.table === 'payment_transactions')).toHaveLength(0);
  });
  it('returns the original payment result when fulfillment already granted access', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    mocks.existingAccess = true;
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValueOnce({ status: 'complete', payment_status: 'paid',
      metadata: { product_id: PRODUCT.id, user_id: SIGNED_IN.id } });
    const res = await POST(makeRequest({ ownSession: { clientSecret: 'cs_test_open_secret_value', bindingToken: 'binding' } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_PAID' });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it.each([false, true])('repeat purchase flag %s governs existing access', async (allow_repeat_purchase) => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    mocks.existingAccess = true;
    mocks.productOverride = { allow_repeat_purchase };
    expect((await POST(makeRequest({}))).status).toBe(allow_repeat_purchase ? 200 : 400);
  });
});

it('refuses mismatched line totals before creating a Stripe session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  mocks.drift = true;
  expect((await POST(makeRequest({}))).status).toBe(500);
  expect(mocks.sessionsCreate).not.toHaveBeenCalled();
});

describe('POST /api/create-payment-intent — pay-what-you-want subscription', () => {
  const pwyw = { product_type: 'subscription', allow_custom_price: true, custom_price_min: 19, billing_interval: 'month', billing_interval_count: 1, recurring_price: 19, trial_days: 7, stripe_product_id: 'prod_sub' };
  const checkoutSession = { id: 'cs_test_pwyw', client_secret: 'cs_test_pwyw_secret_x', expires_at: 1800000000 };
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = pwyw;
    mocks.sessionsCreate.mockResolvedValue(checkoutSession);
  });
  const automaticMethods = async () => vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ ...(await getCheckoutConfig()), paymentMethodMode: 'automatic' });

  it('gives a guest without an address a Checkout Session for the chosen amount, without a trial', async () => {
    await automaticMethods();
    const res = await POST(makeRequest({ customAmount: 30 }));
    expect(await res.json()).toMatchObject({ clientSecret: 'cs_test_pwyw_secret_x', checkoutSessionId: 'cs_test_pwyw', bindingToken: 'binding', trialDays: null });
    expect(res.status).toBe(200);
    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params).toMatchObject({ mode: 'subscription', ui_mode: 'elements', metadata: { product_id: PRODUCT.id, sellf_instance: await getStripeInstanceId() } });
    expect(params.line_items).toEqual([{ quantity: 1, price_data: { currency: 'pln', unit_amount: 3000, tax_behavior: 'inclusive', product: 'prod_sub', recurring: { interval: 'month', interval_count: 1 } } }]);
    expect(params.subscription_data).not.toHaveProperty('trial_period_days');
    expect(mocks.getOrCreateStripeCustomer).not.toHaveBeenCalled();
  });

  it('closes the previous session when the amount changes', async () => {
    await automaticMethods();
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValue({ id: 'cs_test_old', status: 'open', payment_intent: null, metadata: { product_id: PRODUCT.id, sellf_instance: await getStripeInstanceId() } });
    mocks.sessionsExpire.mockResolvedValue({});
    const res = await POST(makeRequest({ customAmount: 30, clientSecret: 'cs_test_old_secret_x', bindingToken: 'binding' }));
    expect(res.status).toBe(200);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_old');
  });
});


describe('product page and embedded checkout', () => {
  const request = { productId: PRODUCT.id, email: 'buyer@example.com' };
  let service: CheckoutService;
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    service = new CheckoutService();
    vi.spyOn(service, 'checkRateLimit').mockResolvedValue();
  });
  afterEach(() => vi.restoreAllMocks());

  it('sends identical Stripe and order lines for an add-on with a 10% coupon', async () => {
    const bumpId = '22222222-2222-4222-8222-222222222222';
    const cart = { ...request, bumpProductIds: [bumpId], couponCode: 'TEN' };
    mocks.bumpRows = [{ ...PRODUCT, id: bumpId, slug: 'addon', name: 'Add-on' }];
    mocks.adminRpc.mockImplementation(async (name: string) => {
      if (name === 'get_product_order_bumps') return { data: [{ bump_product_id: bumpId, bump_currency: 'PLN',
        bump_price: 30, bump_id: 'ob-1', bump_access_duration: 7 }], error: null };
      if (name === 'verify_coupon') return { data: { valid: true, id: 'coupon-1', code: 'TEN',
        discount_type: 'percentage', discount_value: 10, exclude_order_bumps: false }, error: null };
      return { data: null, error: null };
    });
    const place = vi.spyOn(placement, 'placeOrder').mockResolvedValue({ success: true });
    expect((await POST(makeRequest(cart))).status).toBe(200);
    vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ ...(await getCheckoutConfig()), paymentMethodMode: 'automatic' });
    mocks.sessionsCreate.mockResolvedValueOnce({ id: 'cs_embed', client_secret: 'cs_embed_secret_x', expires_at: 1800000000 });
    await service.createCheckoutSession(cart, 'https://shop.example/return');

    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(2);
    const [[page], [embed]] = mocks.sessionsCreate.mock.calls;
    expect([page.ui_mode, embed.ui_mode]).toEqual(['elements', 'embedded_page']);
    expect(embed.line_items).toEqual(page.line_items);
    expect(page.line_items).toMatchObject([
      { quantity: 1, price_data: { unit_amount: 9000 } },
      { quantity: 1, price_data: { unit_amount: 2700 } },
    ]);
    expect(place).toHaveBeenCalledTimes(2);
    const [[, pageOrder, pageLines], [, embedOrder, embedLines]] = place.mock.calls;
    expect([pageOrder.amount, embedOrder.amount]).toEqual([11700, 11700]);
    expect(embedLines).toEqual(pageLines);
    expect(pageLines).toMatchObject([{ product_id: PRODUCT.id, discounted_total: 90 },
      { product_id: bumpId, order_bump_id: 'ob-1', discounted_total: 27 }]);
  });

  it('places two required units on the product page and sends the embed there', async () => {
    mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'hidden', min: 2, max: 2 }] } };
    expect((await POST(makeRequest({ ...request, quantity: 2 }))).status).toBe(200);
    await expect(service.createCheckoutSession(request, 'https://shop.example/return'))
      .rejects.toMatchObject({ statusCode: 422, code: 'STANDARD_CHECKOUT_REQUIRED' });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.sessionsCreate.mock.calls[0][0].line_items).toMatchObject([{ quantity: 1, price_data: { unit_amount: 20000 } }]);
    expect(mocks.adminRpc.mock.calls.filter(([name]) => name === 'place_order')).toMatchObject([
      ['place_order', { p_order: { amount: 20000 }, p_lines: [{ quantity: 2, discounted_total: 200 }] }],
    ]);
  });
});

describe('checkout profile quantity', () => {
  beforeEach(() => { mocks.getUser.mockResolvedValue({ data: { user: null } }); });
  it.each([0, 2, 1.5, '2', null])('refuses non-default quantity without a profile: %s', async quantity => {
    expect((await POST(makeRequest({ quantity }))).status).toBe(400);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
  it.each([0, 6, 1.5, '3'])('refuses quantity outside profile bounds: %s', async quantity => {
    mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'checkout', min: 2, max: 5 }] } };
    expect((await POST(makeRequest({ quantity }))).status).toBe(400);
  });
  it('saves three units and charges a whole Stripe line', async () => {
    mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'checkout', min: 1, max: 5 }] } };
    expect((await POST(makeRequest({ quantity: 3 }))).status).toBe(200);
    expect(mocks.sessionsCreate.mock.calls[0][0].line_items[0]).toMatchObject({ quantity: 1, price_data: { unit_amount: 30000, product_data: { name: 'Course × 3' } } });
    const order = mocks.adminRpc.mock.calls.find(([name]) => name === 'place_order');
    expect(order?.[1].p_lines[0]).toMatchObject({ quantity: 3, unit_price: 100, total_price: 300 });
  });
  it('accepts only the minimum for hidden quantity', async () => {
    mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'hidden', min: 2, max: 5 }] } };
    expect((await POST(makeRequest({ quantity: 3 }))).status).toBe(400);
    expect((await POST(makeRequest({ quantity: 2 }))).status).toBe(200);
  });
});


describe('event checkout', () => {
  const sessionId = '22222222-2222-4222-8222-222222222222';
  beforeEach(() => {
    mocks.productOverride = { event_mode: true };
    mocks.getUser.mockResolvedValue({ data: { user: null } });
  });
  it('requires a session for an event', async () => {
    expect((await POST(makeRequest({ email: 'buyer@example.com' }))).status).toBe(400);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
  it('refuses a full session before creating Stripe checkout', async () => {
    mocks.adminRpc.mockResolvedValue({ data: [], error: null });
    expect((await POST(makeRequest({ sessionId, email: 'buyer@example.com' }))).status).toBe(409);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
  function available(limits = true, failureCode?: string) {
    const original = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) => {
      if (name === 'event_availability') return { data: [{ id: sessionId, title: 'Autumn', starts_at: '2099-01-01T12:00:00Z', remaining: 60,
        current_tier: { id: 'tier', price: 47, seats_left: 30 } }], error: null };
      if (name === 'event_hold_limits') return { data: limits, error: null };
      if (name === 'place_order' && failureCode) return { data: null, error: { code: failureCode, message: failureCode === 'P0429' ? 'event_hold_limit' : 'sold_out' } };
      return original(name, args);
    });
    mocks.sessionsCreate.mockImplementation(async (params: { expires_at: number }) => ({
      id: 'cs_test_1', client_secret: 'cs_test_1_secret_x', expires_at: params.expires_at,
    }));
  }
  it('charges the authoritative tier and saves the same Stripe expiry and session', async () => {
    available();
    const before = Math.floor(Date.now() / 1000);
    const response = await POST(makeRequest({ sessionId, email: 'buyer@example.com' }));
    expect(response.status).toBe(200);
    const params = mocks.sessionsCreate.mock.calls[0][0];
    expect(params.line_items[0].price_data.unit_amount).toBe(4700);
    expect(params.expires_at).toBeGreaterThanOrEqual(before + 1800);
    expect(params.expires_at).toBeLessThanOrEqual(Math.floor(Date.now()/1000) + 1800);
    const args = mocks.adminRpc.mock.calls.find(([name]) => name === 'place_order')![1];
    expect(args.p_lines[0]).toMatchObject({ unit_price: 47, session_id: sessionId });
    expect(Date.parse(args.p_order.expires_at)/1000).toBe(params.expires_at);
  });
  it('returns 429 before Stripe when active holds reach the limit', async () => {
    available(false);
    expect((await POST(makeRequest({ sessionId, email: 'buyer@example.com' }))).status).toBe(429);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
  it.each([['P0409',409],['P0429',429]])('preserves atomic placement error %s after closing Stripe', async (code, status) => {
    available(true, code as string);
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValue({ status: 'open', metadata: { product_id: PRODUCT.id } });
    const response = await POST(makeRequest({ sessionId, email: 'buyer@example.com' }));
    expect(response.status).toBe(status);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_1');
  });
  it.each([[true, 'tx-previous'], [false, undefined]])('leaves out the seats of the buyer\'s own previous session only when it is bound to them (%s)', async (bound, excluded) => {
    available();
    mocks.pendingTransactionId = 'tx-previous';
    mocks.verifyBinding.mockReturnValue(bound);
    mocks.sessionsRetrieve.mockResolvedValue({ status: 'open', metadata: { product_id: PRODUCT.id } });
    await POST(makeRequest({ sessionId, email: 'buyer@example.com', clientSecret: 'cs_test_previous_secret_x', bindingToken: 'binding' }));
    const call = mocks.adminRpc.mock.calls.find(([name]) => name === 'event_availability');
    expect(call?.[1]).toEqual({ p_product_id: PRODUCT.id, p_exclude_transaction: excluded });
    mocks.pendingTransactionId = null;
  });
  it('keeps ordinary checkout expiry unchanged', async () => {
    mocks.productOverride = {};
    expect((await POST(makeRequest({ email: 'buyer@example.com' }))).status).toBe(200);
    expect(mocks.sessionsCreate.mock.calls[0][0].expires_at).toBeUndefined();
  });

});


it.each([null, SIGNED_IN])('opens a Stripe Tax session with an email and no saved address for %j', async user => {
  mocks.getUser.mockResolvedValue({ data: { user } });
  mocks.getOrCreateStripeCustomer.mockResolvedValue('cus_profile');
  mocks.sessionsCreate.mockImplementationOnce(async (params: { customer?: string }) => {
    if (params.customer) throw Object.assign(new Error('Automatic tax calculation in Checkout requires a valid address on the Customer.'), { type: 'StripeInvalidRequestError' });
    return { id: 'cs_test_1', client_secret: 'cs_test_1_secret_x' };
  });
  mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'] }] } };
  vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ tax_mode: 'stripe_tax', automatic_tax: { enabled: true }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto', expires_hours: 24 } as Awaited<ReturnType<typeof getCheckoutConfig>>);
  expect((await POST(makeRequest({ email: 'company@example.com' }))).status).toBe(200);
  expect(mocks.getOrCreateStripeCustomer).not.toHaveBeenCalled();
  expect(mocks.sessionsCreate.mock.calls[0][0]).toMatchObject({
    customer_email: user?.email ?? 'company@example.com', automatic_tax: { enabled: true }, tax_id_collection: { enabled: true },
  });
});

it.each(['pl', 'en'])('saves checkout language %s on the session and intent', async locale => {
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  expect((await POST(makeRequest({ locale }))).status).toBe(200);
  const params = mocks.sessionsCreate.mock.calls[0][0];
  expect(params.metadata.locale).toBe(locale);
  expect(params.payment_intent_data.metadata.locale).toBe(locale);
});
it.each(['pl', 'en'])('saves checkout language %s on a chosen-amount subscription', async locale => {
  mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
  mocks.getOrCreateStripeCustomer.mockResolvedValue('cus_sub');
  mocks.productOverride = { product_type: 'subscription', allow_custom_price: true, custom_price_min: 1, billing_interval: 'month', billing_interval_count: 1, recurring_price: 10 };
  mocks.sessionsCreate.mockResolvedValue({ id: 'cs_test_1', client_secret: 'cs_test_1_secret_x', expires_at: 1800000000 });
  vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ ...(await getCheckoutConfig()), paymentMethodMode: 'automatic' });
  expect((await POST(makeRequest({ customAmount: 10, locale }))).status).toBe(200);
  expect(mocks.sessionsCreate.mock.calls[0][0]).toMatchObject({ locale, metadata: { locale, user_id: SIGNED_IN.id }, subscription_data: { metadata: { locale, user_id: SIGNED_IN.id } } });
});

describe('cart change on an open checkout session (W219)', () => {
  const OPEN_SECRET = 'cs_test_open_secret_value';
  const EVENT_SESSION = '22222222-2222-4222-8222-222222222222';
  const EMAIL = 'guest@example.com';
  const QUANTITY_PROFILE = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'checkout', min: 1, max: 5 }] } };
  type Params = { line_items: Array<{ price_data: { unit_amount: number } }>; metadata: Record<string, string>; payment_intent_data: { metadata: Record<string, string> } };
  let session: Record<string, unknown>;
  const sum = (params: Params) => params.line_items.reduce((total, item) => total + item.price_data.unit_amount, 0);
  const rpcCalls = (name: string) => mocks.adminRpc.mock.calls.filter(([called]) => called === name);
  const change = (body: Record<string, unknown>) => POST(makeRequest({ email: EMAIL, clientSecret: OPEN_SECRET, bindingToken: 'binding', ...body }));

  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.verifyBinding.mockReturnValue(true);
    mocks.productOverride = QUANTITY_PROFILE;
    session = {
      id: 'cs_test_open', object: 'checkout.session', status: 'open', mode: 'payment', ui_mode: 'elements', locale: 'en',
      payment_intent: null, expires_at: Math.floor(Date.now() / 1000) + 3600, client_secret: OPEN_SECRET,
      metadata: { product_id: PRODUCT.id, user_id: '', email: EMAIL, success_url: '', sf_attr_ref: 'first-visit' },
    };
    mocks.sessionsRetrieve.mockReset().mockImplementation(async () => session);
    mocks.sessionsExpire.mockResolvedValue({});
    mocks.sessionsUpdate.mockImplementation(async (_id: string, params: Params) => ({
      ...session, metadata: { ...(session.metadata as object), ...params.metadata }, amount_subtotal: sum(params),
    }));
    const original = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) => {
      if (name === 'begin_pending_order_update') return { data: { success: true, transaction_id: 'tx-1', version: 2, amount: 0 }, error: null };
      if (name === 'finish_pending_order_update') return { data: { success: true, transaction_id: 'tx-1', version: 2 }, error: null };
      if (name === 'verify_coupon') return { data: { valid: true, id: 'coupon-1', code: 'HALF', discount_type: 'percentage', discount_value: 50, exclude_order_bumps: false }, error: null };
      return original(name, args);
    });
  });

  it.each(['elements', 'embedded_page'])('replaces an open %s session when buying managed', async ui_mode => {
    session.ui_mode = ui_mode;
    mocks.productOverride = { ...QUANTITY_PROFILE, sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' };
    mocks.sessionsCreate.mockResolvedValueOnce({ id: 'cs_test_new', client_secret: 'cs_test_new_secret_x', expires_at: 1800000000 });
    const response = await change({ quantity: 2 });
    expect(await response.json()).toMatchObject({ checkoutSessionId: 'cs_test_new', uiMode: 'embedded_page' });
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_open');
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(rpcCalls('begin_pending_order_update')).toHaveLength(0);
    expect(rpcCalls('place_order')).toHaveLength(1);
  });

  it('updates the same session when the quantity changes and never creates or expires one', async () => {
    const response = await change({ quantity: 3 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ clientSecret: OPEN_SECRET, checkoutSessionId: 'cs_test_open' });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
    expect(mocks.sessionsUpdate).toHaveBeenCalledTimes(1);
    const [id, params] = mocks.sessionsUpdate.mock.calls[0] as [string, Params];
    expect(id).toBe('cs_test_open');
    expect(sum(params)).toBe(30000);
    expect(rpcCalls('place_order')).toHaveLength(0);
    expect(rpcCalls('begin_pending_order_update')[0][1]).toMatchObject({
      p_order: expect.objectContaining({ session_id: 'cs_test_open', customer_email: EMAIL, coupon_id: null }),
      p_lines: [expect.objectContaining({ product_id: PRODUCT.id, quantity: 3, total_price: 300, discounted_total: 300 })],
    });
    // Stripe carries the stored cart version; only its confirmed answer makes it the saved order.
    expect(params.metadata).toMatchObject({ sellf_cart_version: '2' });
    expect(rpcCalls('finish_pending_order_update')[0][1]).toEqual({ p_session_id: 'cs_test_open', p_version: 2, p_confirmed: true });
  });

  it('applies a coupon to the open session with matching amount, metadata and installation marker', async () => {
    expect((await change({ quantity: 2, couponCode: 'half' })).status).toBe(200);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    const params = mocks.sessionsUpdate.mock.calls[0][1] as Params;
    expect(sum(params)).toBe(10000);
    const sellf_instance = await getStripeInstanceId();
    expect(params.metadata).toMatchObject({ coupon_id: 'coupon-1', has_coupon: 'true', product_id: PRODUCT.id, sellf_instance, sf_attr_ref: 'first-visit' });
    expect(params.payment_intent_data.metadata).toMatchObject({ coupon_id: 'coupon-1', sellf_instance });
    expect(rpcCalls('begin_pending_order_update')[0][1].p_order).toMatchObject({ coupon_id: 'coupon-1', metadata: expect.objectContaining({ coupon_id: 'coupon-1' }) });
  });

  it('keeps bank confirmation open on reload and on every check until restart', async () => {
    Object.assign(session, { payment_status: 'unpaid', payment_intent: { status: 'requires_action' } });
    for (const response of [
      await change({}),
      await POST(makeRequest({ ownSession: { clientSecret: OPEN_SECRET, bindingToken: 'binding' } })),
      await change({ expireOnly: true }),
    ]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_ACTION' });
    }
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect((await change({ expireOnly: true, cancelAction: true })).status).toBe(200);
    expect(mocks.sessionsExpire).toHaveBeenCalledOnce();
  });

  it('keeps the previous attempt when Stripe cannot confirm a restart', async () => {
    Object.assign(session, { payment_status: 'unpaid', payment_intent: { status: 'requires_action' } });
    mocks.sessionsExpire.mockRejectedValueOnce(new Error('offline'));
    expect((await change({ expireOnly: true, cancelAction: true })).status).toBe(503);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  // Failed SEPA invoice payment and scheduled card retry observed in Stripe test mode.
  const invoice = { id: 'in_1', status: 'open', billing_reason: 'subscription_create', next_payment_attempt: Math.floor(Date.now() / 1000) + 5 * 86400 };
  const sub = { id: 'sub_1', status: 'past_due', latest_invoice: invoice.id };
  const payments = (status: string) => ({ has_more: false, data: [{
    status: 'open', is_default: true, payment: { type: 'payment_intent', payment_intent: { status } },
  }] });
  function unpaidSubscription(status = sub.status) {
    Object.assign(session, { mode: 'subscription', subscription: sub.id, status: 'complete', payment_status: 'unpaid' });
    mocks.subscriptionRetrieve.mockResolvedValue({ ...sub, status });
    mocks.invoiceRetrieve.mockReset().mockResolvedValue(invoice);
    mocks.invoicePayments.mockReset().mockResolvedValue(payments('requires_payment_method'));
    mocks.subscriptionCancel.mockResolvedValue({ ...sub, status: 'canceled' });
    mocks.voidInvoice.mockResolvedValue({ ...invoice, status: 'void' });
  }

  it('ends a past due subscription and voids its open invoice before allowing another payment', async () => {
    unpaidSubscription();
    expect((await change({ expireOnly: true })).status).toBe(200);
    expect(mocks.subscriptionCancel).toHaveBeenCalledExactlyOnceWith(sub.id);
    expect(mocks.voidInvoice).toHaveBeenCalledExactlyOnceWith(invoice.id);
    expect(mocks.subscriptionCancel).toHaveBeenCalledBefore(mocks.voidInvoice);
    expect(mocks.voidInvoice).toHaveBeenCalledBefore(mocks.writes);
  });

  it('accepts a first invoice Stripe already voided when ending an incomplete subscription', async () => {
    unpaidSubscription('incomplete');
    mocks.invoiceRetrieve.mockImplementation(async () => mocks.subscriptionCancel.mock.calls.length
      ? { ...invoice, status: 'void' } : invoice);
    mocks.subscriptionCancel.mockResolvedValue({ ...sub, status: 'incomplete_expired' });
    expect((await change({ expireOnly: true })).status).toBe(200);
    expect(mocks.subscriptionCancel).toHaveBeenCalledOnce();
    expect(mocks.voidInvoice).not.toHaveBeenCalled();
  });

  it.each(['paid', 'renewal'])('leaves a %s invoice alone on return to checkout', async state => {
    unpaidSubscription();
    mocks.invoiceRetrieve.mockResolvedValue(state === 'paid' ? { ...invoice, status: 'paid' }
      : { ...invoice, billing_reason: 'subscription_cycle' });
    const res = await change({ expireOnly: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: state === 'paid' ? 'CHECKOUT_PAYMENT_PAID' : 'CHECKOUT_PAYMENT_PENDING' });
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
    expect(mocks.voidInvoice).not.toHaveBeenCalled();
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it.each(['subscriptionCancel', 'voidInvoice'] as const)('leaves the order intact if %s fails', async operation => {
    unpaidSubscription();
    mocks[operation].mockRejectedValueOnce(new Error('offline'));
    expect((await change({ expireOnly: true })).status).toBe(503);
    expect(mocks.writes).not.toHaveBeenCalled();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('finishes voiding the first invoice of a subscription ended by an earlier check', async () => {
    unpaidSubscription('canceled');
    mocks.voidInvoice.mockRejectedValueOnce(new Error('offline'));
    expect((await change({ expireOnly: true })).status).toBe(503);
    expect(mocks.writes).not.toHaveBeenCalled();
    expect((await change({ expireOnly: true })).status).toBe(200);
    expect(mocks.voidInvoice).toHaveBeenCalledTimes(2);
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
  });

  it.each(['canceled', 'incomplete_expired'])('retires an already ended %s subscription immediately', async status => {
    unpaidSubscription(status);
    mocks.invoiceRetrieve.mockResolvedValue({ ...invoice, status: 'void' });
    expect((await change({ expireOnly: true })).status).toBe(200);
    expect(mocks.invoicePayments).not.toHaveBeenCalled();
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
    expect(mocks.voidInvoice).not.toHaveBeenCalled();
  });

  it.each(['paid', 'processing', 'session paid'])('rechecks a failed subscription before ending it (%s)', async status => {
    unpaidSubscription();
    if (status === 'session paid') mocks.sessionsRetrieve.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, payment_status: 'paid' });
    else mocks.invoicePayments.mockResolvedValueOnce(payments('requires_payment_method')).mockResolvedValueOnce(
      status === 'paid' ? { data: [{ status: 'paid' }] } : payments('processing'));
    const res = await change({ expireOnly: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: status === 'processing' ? 'CHECKOUT_PAYMENT_PENDING' : 'CHECKOUT_PAYMENT_PAID' });
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
    expect(mocks.voidInvoice).not.toHaveBeenCalled();
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it.each([
    ['requires_payment_method', 200], ['canceled', 200], ['processing', 409], ['succeeded', 409], [null, 409],
  ] as const)('uses the subscription invoice payment (%s) before reopening', async (status, expected) => {
    unpaidSubscription();
    mocks.invoicePayments.mockResolvedValue(status ? payments(status) : { data: [] });
    const res = await change({});
    expect(res.status).toBe(expected);
    expect(mocks.subscriptionRetrieve).toHaveBeenCalledWith('sub_1');
    expect(mocks.invoicePayments).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'in_1', expand: ['data.payment.payment_intent'] }));
    if (expected === 409) expect(await res.json()).toMatchObject({ code: status === 'succeeded' ? 'CHECKOUT_PAYMENT_PAID' : 'CHECKOUT_PAYMENT_PENDING' });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it.each([['paid', 409], ['canceled', 200]] as const)('uses the %s invoice payment without an intent', async (status, expected) => {
    unpaidSubscription();
    session.subscription = { ...sub, latest_invoice: invoice };
    mocks.invoicePayments.mockResolvedValue({ data: [{ status, payment: { type: 'payment_record' } }] });
    const res = await change({ expireOnly: true });
    expect(res.status).toBe(expected);
    if (expected === 409) expect(await res.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_PAID' });
  });

  it('limits checks separately from opening checkout', async () => {
    const limit = vi.mocked(checkRateLimit);
    limit.mockResolvedValueOnce(false);
    expect((await change({ expireOnly: true })).status).toBe(429);
    expect(mocks.sessionsRetrieve).not.toHaveBeenCalled();
    await change({});
    expect(limit.mock.calls[0][0]).not.toBe(limit.mock.calls[1][0]);
    expect(limit.mock.calls[1][0]).toBe('create_payment_intent');
  });

  // Stripe test-mode responses plus intermediate states and missing intent expansions.
  it.each([
    ['complete', 'unpaid', 'processing', 'PENDING'],
    ['open', 'unpaid', 'processing', 'PENDING'],
    ['complete', 'unpaid', 'requires_capture', 'PENDING'],
    ['complete', 'paid', 'succeeded', 'PAID'],
    ['open', 'unpaid', 'succeeded', 'PAID'],
    ['complete', 'paid', null, 'PAID'],
    ['complete', 'no_payment_required', null, 'PAID'],
    ['complete', 'unpaid', null, 'PENDING'],
  ])('keeps the original order for %s / %s / %s', async (status, payment_status, intent, outcome) => {
    Object.assign(session, { status, payment_status, payment_intent: intent && { id: 'pi_1', status: intent } });
    mocks.piRetrieve.mockResolvedValue(session.payment_intent);
    const ownSession = { clientSecret: OPEN_SECRET, bindingToken: 'binding' };
    for (const response of [
      await change({ couponCode: 'half' }),
      await change({ expireOnly: true }),
      await change({ expireOnly: true, cancelAction: true }),
      await POST(makeRequest({ ownSession })),
    ]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: `CHECKOUT_PAYMENT_${outcome}` });
    }
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(rpcCalls('place_order')).toHaveLength(0);
  });

  it.each([
    ['open', 'requires_action', 1],
    ['complete', 'requires_payment_method', 0],
    ['complete', 'canceled', 0],
  ])('reopens after %s / %s', async (status, intent, expires) => {
    Object.assign(session, { status, payment_status: 'unpaid', payment_intent: { id: 'pi_1', status: intent } });
    mocks.piRetrieve.mockResolvedValue(session.payment_intent);
    expect((await change({ quantity: 2, cancelAction: true })).status).toBe(200);
    expect(mocks.sessionsExpire).toHaveBeenCalledTimes(expires);
    expect(mocks.sessionsCreate).toHaveBeenCalledOnce();
  });

  it('returns the result when payment finishes just before expiration', async () => {
    mocks.sessionsExpire.mockImplementationOnce(async () => {
      Object.assign(session, { status: 'complete', payment_status: 'paid' });
      throw Object.assign(new Error('Checkout Session is complete'), { statusCode: 400 });
    });
    const res = await change({ expireOnly: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_PAID' });
    expect(mocks.sessionsExpire).toHaveBeenCalledOnce();
  });

  it('keeps a remembered session when Stripe cannot be reached', async () => {
    mocks.sessionsRetrieve.mockRejectedValueOnce(new Error('offline'));
    const response = await POST(makeRequest({ ownSession: { clientSecret: OPEN_SECRET, bindingToken: 'binding' } }));
    expect(response.status).toBe(503);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('keeps one session across successive cart changes', async () => {
    for (const quantity of [2, 4, 1]) expect((await change({ quantity })).status).toBe(200);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(mocks.sessionsUpdate.mock.calls.map(([, params]) => sum(params as Params))).toEqual([20000, 40000, 10000]);
  });

  it.each([
    ['a different email', () => { session.metadata = { ...(session.metadata as object), email: 'other@example.com' }; }],
    ['a different language', () => { session.locale = 'pl'; }],
    ['an event product', () => {
      mocks.productOverride = { ...QUANTITY_PROFILE, event_mode: true };
      const original = mocks.adminRpc.getMockImplementation()!;
      mocks.adminRpc.mockImplementation(async (name: string, args: unknown) => {
        if (name === 'event_availability') return { data: [{ id: EVENT_SESSION, title: 'Autumn', starts_at: '2099-01-01T12:00:00Z', remaining: 60, current_tier: { id: 'tier', price: 47, seats_left: 30 } }], error: null };
        if (name === 'event_hold_limits') return { data: true, error: null };
        return original(name, args);
      });
    }],
  ])('creates a new session instead of updating %s', async (_label, arrange) => {
    arrange();
    mocks.sessionsCreate.mockImplementation(async (params: { expires_at?: number }) => ({ id: 'cs_test_new', client_secret: 'cs_test_new_secret_x', expires_at: params.expires_at ?? 0 }));
    const response = await change({ quantity: 2, sessionId: EVENT_SESSION });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checkoutSessionId: 'cs_test_new' });
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(rpcCalls('begin_pending_order_update')).toHaveLength(0);
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
  });

  it('replaces the session when the order snapshot cannot be updated', async () => {
    const original = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) =>
      name === 'begin_pending_order_update' ? { data: { success: false, error: 'order_not_replaceable' }, error: null } : original(name, args));
    const response = await change({ quantity: 2 });
    expect(response.status).toBe(200);
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_open');
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
  });

  it('replaces the session when Stripe reports a total different from the cart', async () => {
    mocks.sessionsUpdate.mockImplementation(async () => ({ ...session, amount_subtotal: 1 }));
    const response = await change({ quantity: 2 });
    expect(response.status).toBe(200);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_open');
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
    expect(sum(mocks.sessionsCreate.mock.calls[0][0] as Params)).toBe(20000);
    expect(rpcCalls('finish_pending_order_update')[0][1]).toMatchObject({ p_version: 2, p_confirmed: false });
  });

  it('replaces the session when Stripe answers without the stored cart version', async () => {
    mocks.sessionsUpdate.mockImplementation(async (_id: string, params: Params) => ({ ...session, amount_subtotal: sum(params) }));
    expect((await change({ quantity: 2 })).status).toBe(200);
    expect(rpcCalls('finish_pending_order_update')[0][1]).toMatchObject({ p_version: 2, p_confirmed: false });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
  });

  it('answers 409 while another update of the same session runs, touching neither Stripe nor the session', async () => {
    const original = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) =>
      name === 'begin_pending_order_update' ? { data: { success: false, error: 'update_in_progress' }, error: null } : original(name, args));
    const response = await change({ quantity: 2 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'CHECKOUT_UPDATE_IN_PROGRESS' });
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('refuses to update a session bound to someone else', async () => {
    mocks.verifyBinding.mockReturnValue(false);
    expect((await change({ quantity: 2 })).status).toBe(403);
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(rpcCalls('begin_pending_order_update')).toHaveLength(0);
  });

  it('closes the open session when a full-discount coupon grants access instead', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    session.metadata = { ...(session.metadata as object), user_id: SIGNED_IN.id, email: SIGNED_IN.email };
    const original = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) => name === 'verify_coupon'
      ? { data: { valid: true, id: 'coupon-free', code: 'FREE', discount_type: 'percentage', discount_value: 100, exclude_order_bumps: false }, error: null }
      : original(name, args));
    mocks.userRpc.mockResolvedValue({ data: { success: true }, error: null });
    await change({ couponCode: 'free' });
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_open');
  });
});

describe("another installation's open session (W219b)", () => {
  const FOREIGN_SECRET = 'cs_test_foreign_secret_value';
  const EMAIL = 'guest@example.com';
  const rpcNames = () => mocks.adminRpc.mock.calls.map(([name]) => name);

  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.verifyBinding.mockReturnValue(true);
    mocks.productOverride = { checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'checkout', min: 1, max: 5 }] } };
    mocks.sessionsRetrieve.mockResolvedValue({
      id: 'cs_test_foreign', object: 'checkout.session', status: 'open', mode: 'payment', ui_mode: 'elements', locale: 'en',
      payment_intent: null, expires_at: Math.floor(Date.now() / 1000) + 3600, client_secret: FOREIGN_SECRET,
      metadata: { product_id: PRODUCT.id, user_id: '', email: EMAIL, success_url: '', sellf_instance: 'another-installation-marker' },
    });
    mocks.sessionsCreate.mockResolvedValue({ id: 'cs_test_own', client_secret: 'cs_test_own_secret_x' });
  });

  it('is neither updated nor expired on a cart change; this installation opens its own session', async () => {
    const response = await POST(makeRequest({ email: EMAIL, quantity: 2, clientSecret: FOREIGN_SECRET, bindingToken: 'binding' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checkoutSessionId: 'cs_test_own' });
    expect(mocks.sessionsUpdate).not.toHaveBeenCalled();
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
    expect(rpcNames()).not.toContain('begin_pending_order_update');
    expect(mocks.adminInserts.filter(({ table }) => table === 'payment_transactions')).toHaveLength(0);
  });

  it('is not expired when the page closes', async () => {
    const response = await POST(makeRequest({ clientSecret: FOREIGN_SECRET, bindingToken: 'binding', expireOnly: true }));
    expect(response.status).toBe(200);
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });
});

describe('POST /api/create-payment-intent — seller minimum without an amount', () => {
  const PWYW = { allow_custom_price: true, custom_price_min: 5 };
  beforeEach(() => { mocks.getUser.mockResolvedValue({ data: { user: null } }); });

  it('refuses a price under the minimum and places no order', async () => {
    mocks.productOverride = { ...PWYW, price: 0 };
    const res = await POST(makeRequest({ email: 'guest@example.com' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('at least 5 PLN');
    expect(mocks.adminRpc.mock.calls.some(([name]) => name === 'place_order')).toBe(false);
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it('sells at the price when it is not under the minimum', async () => {
    mocks.productOverride = { ...PWYW, price: 20 };
    expect((await POST(makeRequest({ email: 'guest@example.com' }))).status).toBe(200);
  });

  it('refuses a subscription billed under the minimum when no amount is chosen', async () => {
    mocks.productOverride = { ...PWYW, price: 0, recurring_price: 2, product_type: 'subscription', billing_interval: 'month' };
    const res = await POST(makeRequest({ email: 'guest@example.com' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('at least 5 PLN');
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
});

describe('POST /api/create-payment-intent — coupon that the claim did not use', () => {
  it('answers COUPON_OWNED_PRODUCT and gives no add-ons when access arrived during the request', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    mocks.adminRpc.mockImplementation(async (name: string) => {
      if (name === 'verify_coupon') return { data: { valid: true, id: 'c-1', code: 'FREE100', discount_type: 'percentage', discount_value: 100, exclude_order_bumps: false }, error: null };
      if (name === 'grant_free_for_user') { mocks.existingAccess = true; return { data: false, error: null }; }
      return { data: null, error: null };
    });
    mocks.userRpc.mockResolvedValue({ data: [], error: null });
    const res = await POST(makeRequest({ couponCode: 'free100' }));
    expect(await res.json()).toMatchObject({ code: 'COUPON_OWNED_PRODUCT' });
    expect(mocks.adminRpc.mock.calls.some(([name]) => name === 'grant_product_and_bundle_components')).toBe(false);
  });
});

it('refuses a shared domain ending as the license domain before a checkout session exists', async () => {
  mocks.productOverride = { custom_checkout_fields: [{ id: '_sellf_license_domain', type: 'domain', label: 'Domain', required: true, max_length: 253 }] };
  const response = await POST(makeRequest({ productId: PRODUCT.id, email: 'guest@example.com', customFieldValues: { _sellf_license_domain: 'com.pl' } }));
  expect(response.status).toBe(400);
  expect((await response.json()).details).toEqual({ _sellf_license_domain: 'shared_domain' });
});

describe('Managed Payments', () => {
  const product = { sales_mode: 'managed', stripe_tax_code: 'txcd_20060258', price: 500 };
  const bump = { ...PRODUCT, ...product, stripe_tax_code: 'txcd_10302000', id: '22222222-2222-4222-8222-222222222222', name: 'Book' };
  const cart = { productId: PRODUCT.id, email: 'buyer@example.com', bumpProductIds: [bump.id], couponCode: 'TEN' };
  const places = () => mocks.adminRpc.mock.calls.filter(([name]) => name === 'place_order');
  let service: CheckoutService;
  beforeEach(() => {
    service = new CheckoutService();
    vi.spyOn(service, 'checkRateLimit').mockResolvedValue();
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = { ...product };
    mocks.bumpRows = [bump];
    const rpc = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) => {
      if (name === 'get_product_order_bumps') return { data: [{ bump_product_id: bump.id, bump_currency: 'PLN',
        bump_price: 100, bump_id: 'ob-1', bump_access_duration: 7 }] };
      if (name === 'verify_coupon') return { data: { valid: true, id: 'coupon-1', code: 'TEN',
        discount_type: 'percentage', discount_value: 10, exclude_order_bumps: false } };
      return rpc(name, args);
    });
    mocks.sessionsCreate.mockImplementation(async params => ({
      id: 'cs_test_mp', client_secret: 'cs_test_mp_secret_x', expires_at: params.expires_at ?? 1800000000, livemode: false,
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    mocks.managedEnabled = true;
    mocks.bundleEvent = false;
    mocks.paymentConfig = null;
  });

  for (const tax_mode of ['local', 'stripe_tax'] as const) {
    it.each(['automatic', 'stripe_preset', 'custom'] as const)(tax_mode + ' / %s uses only MP parameters at both entries', async mode => {
      const config = { ...await getCheckoutConfig(), tax_mode, automatic_tax: { enabled: tax_mode === 'stripe_tax' },
        paymentMethodMode: mode, stripePresetId: 'pmc_test', payment_method_types: ['card'], expires_hours: 3 };
      vi.mocked(getCheckoutConfig).mockResolvedValueOnce(config).mockResolvedValueOnce(config);
      mocks.paymentConfig = { config_mode: mode, stripe_pmc_id: 'pmc_test', custom_payment_methods: [{ type: 'card', enabled: true }] };
      const response = await POST(makeRequest({ ...cart, sales_mode: 'direct', stripe_tax_code: 'txcd_10000000' }));
      expect(await response.json()).toMatchObject({ uiMode: 'embedded_page', clientSecret: 'cs_test_mp_secret_x' });
      await service.createCheckoutSession(cart, 'https://shop.example/return');
      expect(mocks.sessionsCreate).toHaveBeenCalledTimes(2);
      expect(mocks.getOrCreateStripeCustomer).not.toHaveBeenCalled();
      expect(getOrCreateStripeTaxRate).not.toHaveBeenCalled();
      const marker = { sellf_instance: await getStripeInstanceId() };
      for (const [i, [params]] of mocks.sessionsCreate.mock.calls.entries()) {
        expect(params).toStrictEqual({
          mode: 'payment', managed_payments: { enabled: true }, ui_mode: 'embedded_page', redirect_on_completion: 'always',
          return_url: i ? 'https://shop.example/return' : expect.stringContaining('session_id={CHECKOUT_SESSION_ID}'),
          locale: i ? 'auto' : 'en', customer_email: cart.email, client_reference_id: cart.email,
          metadata: expect.objectContaining({ ...marker, product_id: PRODUCT.id, coupon_code: 'TEN' }),
          expires_at: expect.any(Number), payment_intent_data: { metadata: marker },
          line_items: [
            { quantity: 1, price_data: { currency: 'pln', unit_amount: 45000, tax_behavior: 'inclusive',
              product_data: { name: 'Course', tax_code: product.stripe_tax_code, metadata: { product_id: PRODUCT.id } } } },
            { quantity: 1, price_data: { currency: 'pln', unit_amount: 9000, tax_behavior: 'inclusive',
              product_data: { name: 'Book', tax_code: bump.stripe_tax_code, metadata: { product_id: bump.id, is_bump: 'true' } } } },
          ],
        });
        expect(params.expires_at - Math.floor(Date.now() / 1000)).toBeCloseTo(10800, -1);
        expect(places()[i][1].p_order).toMatchObject({ amount: 54000, sales_mode: 'managed', expires_at: new Date(params.expires_at * 1000).toISOString() });
        expect(places()[i][1].p_lines).toMatchObject([450, 90].map(discounted_total => ({ discounted_total, tax_behavior: 'inclusive', vat_rate: null })));
      }
    });
  }

  it('prices two units with the coupon and one add-on, accepting a zero VAT rate', async () => {
    mocks.productOverride = { ...product, price_includes_vat: false, vat_rate: 0,
      checkout_profile: { v: 1, modules: [{ id: 'quantity', mode: 'checkout', min: 1, max: 2 }] } };
    expect((await POST(makeRequest({ ...cart, quantity: 2 }))).status).toBe(200);
    const amounts = mocks.sessionsCreate.mock.calls[0][0].line_items.map((line: { price_data: { unit_amount: number } }) => line.price_data.unit_amount);
    expect(amounts).toEqual([90000, 9000]);
    expect(places()[0][1].p_order.amount).toBe(amounts[0] + amounts[1]);
    expect(places()[0][1].p_lines[0]).toMatchObject({ quantity: 2, tax_behavior: 'inclusive' });
  });

  it.each([
    ['MANAGED_PAYMENTS_DISABLED', {}, {}, false],
    ['MANAGED_TAX_CODE_INVALID', { stripe_tax_code: null }, {}],
    ['MANAGED_TAX_CODE_INVALID', { stripe_tax_code: 'txcd_99999999' }, {}],
    ['MANAGED_TAX_CODE_INVALID', {}, { stripe_tax_code: null }],
    ['MANAGED_TAX_CODE_INVALID', {}, { stripe_tax_code: 'invalid' }],
    ['MANAGED_TAX_CODE_INVALID', {}, { stripe_tax_code: 'txcd_00000001' }],
    ['BUMP_SALES_MODE_MISMATCH', {}, { sales_mode: null }],
    ['BUMP_SALES_MODE_MISMATCH', { sales_mode: 'direct' }, {}],
    ['MANAGED_SUBSCRIPTION_UNAVAILABLE', { product_type: 'subscription' }, {}],
    ['MANAGED_CUSTOM_PRICE_UNAVAILABLE', { allow_custom_price: true }, {}],
    ['MANAGED_EVENT_UNAVAILABLE', { event_mode: true }, {}],
    ['MANAGED_EVENT_UNAVAILABLE', { is_bundle: true }, {}],
    ['MANAGED_EVENT_UNAVAILABLE', {}, { is_bundle: true }],
    ['MANAGED_BANK_TRANSFER_UNAVAILABLE', { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } }, {}],
    ['MANAGED_NET_PRICE_UNAVAILABLE', { price_includes_vat: false }, {}],
    ['MANAGED_NET_PRICE_UNAVAILABLE', {}, { price_includes_vat: false }],
  ] as const)('refuses %s before Stripe and placement (%#)', async (code, main, extra, enabled = true) => {
    mocks.productOverride = { ...product, ...main };
    mocks.bumpRows = [{ ...bump, ...extra }];
    mocks.managedEnabled = enabled;
    mocks.bundleEvent = true;
    const response = await POST(makeRequest({ ...cart, locale: 'pl' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code, error: expect.any(String) });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(mocks.sessionsRetrieve).not.toHaveBeenCalled();
    expect(mocks.getOrCreateStripeCustomer).not.toHaveBeenCalled();
    expect(getOrCreateStripeTaxRate).not.toHaveBeenCalled();
    expect(places()).toHaveLength(0);
    expect(mocks.adminRpc.mock.calls.some(([name]) => name === 'verify_coupon')).toBe(false);
  });

  it('requires the product page for terms before placement', async () => {
    vi.mocked(getCheckoutConfig).mockResolvedValueOnce({ ...await getCheckoutConfig(), collect_terms_of_service: true });
    await expect(service.createCheckoutSession(cart, 'https://shop.example/return', undefined, { locale: 'pl' }))
      .rejects.toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', statusCode: 422, message: expect.stringContaining('regulamin') });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(places()).toHaveLength(0);
  });
  it('expires the managed session on failed placement without disclosing a client secret', async () => {
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValueOnce({ status: 'open', metadata: { product_id: PRODUCT.id } });
    mocks.pendingInsertError = { message: 'unavailable' };
    const response = await POST(makeRequest(cart));
    expect(mocks.sessionsCreate.mock.calls[0][0].managed_payments).toEqual({ enabled: true });
    expect(await response.json()).not.toHaveProperty('clientSecret');
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_mp');
  });
  it('returns a retry message after Stripe failure and keeps the same mode', async () => {
    const details = { type: 'StripeInvalidRequestError', code: 'parameter_invalid_string_blank',
      param: 'tax_code', message: 'unavailable' };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.sessionsCreate.mockRejectedValueOnce(Object.assign(new Error(details.message), details, { raw: {} }));
    const response = await POST(makeRequest({ ...cart, locale: 'pl' }));
    expect(log).toHaveBeenCalledWith('[checkout-order] Managed session failed', details);
    expect(await response.json()).toMatchObject({ code: 'MANAGED_SESSION_FAILED', error: expect.stringContaining('ponownie') });
    expect(places()).toHaveLength(0);
    expect((await POST(makeRequest(cart))).status).toBe(200);
    expect(mocks.sessionsCreate.mock.calls.map(([p]) => p.managed_payments)).toEqual([{ enabled: true }, { enabled: true }]);
  });
});

it.each([
  ['event', { event_mode: true }],
  ['subscription', { product_type: 'subscription' }],
  ['managed', { sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }],
] as const)('requires product currency for %s before reserving a coupon', async (_, product) => {
  mocks.productOverride = product;
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  const result = await POST(makeRequest({ currency: 'EUR', couponCode: 'TEN' }));
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({ code: 'PRODUCT_CURRENCY_REQUIRED' });
  expect(mocks.adminRpc.mock.calls.some(([name]) => name === 'verify_coupon')).toBe(false);
  expect(mocks.sessionsCreate).not.toHaveBeenCalled();
});

describe('Managed Payments — product page (MP5)', () => {
  const product = { sales_mode: 'managed', stripe_tax_code: 'txcd_20060158', price: 500 };
  const config = async (over: Record<string, unknown>) => ({ ...await getCheckoutConfig(), ...over });
  const places = () => mocks.adminRpc.mock.calls.filter(([name]) => name === 'place_order');
  const details = () => mocks.adminRpc.mock.calls.filter(([name]) => name === 'set_payment_order_details');
  const guest = { email: 'buyer@example.com', termsAccepted: true };
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.productOverride = { ...product };
    mocks.managedEnabled = true;
    const rpc = mocks.adminRpc.getMockImplementation()!;
    mocks.adminRpc.mockImplementation(async (name: string, args: unknown) =>
      name === 'set_payment_order_details' ? { data: 1, error: null } : rpc(name, args));
    mocks.sessionsCreate.mockImplementation(async params => ({
      id: 'cs_test_mp', client_secret: 'cs_test_mp_secret_x', expires_at: params.expires_at, livemode: false,
    }));
    vi.mocked(holdCheckout).mockResolvedValue({ ok: true, limited: false });
  });

  it.each([undefined, false, 'true'])('refuses a guest without accepted terms (%s)', async termsAccepted => {
    vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ collect_terms_of_service: true }));
    const response = await POST(makeRequest({ email: guest.email, termsAccepted }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'MANAGED_TERMS_REQUIRED' });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ collect_terms_of_service: false }));
  });

  it.each([['guest who accepted', null, true], ['signed-in buyer', SIGNED_IN, undefined]] as const)(
    'opens the frame for a %s when terms are required', async (_, user, termsAccepted) => {
      vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ collect_terms_of_service: true }));
      mocks.getUser.mockResolvedValue({ data: { user } });
      const response = await POST(makeRequest({ email: guest.email, termsAccepted }));
      expect(await response.json()).toMatchObject({ clientSecret: 'cs_test_mp_secret_x', uiMode: 'embedded_page' });
      vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ collect_terms_of_service: false }));
    });

  it.each([
    ['stripe_tax', false, null, 422], ['stripe_tax', false, 23, 422], ['stripe_tax', false, 0, 200],
    ['stripe_tax', true, null, 200], ['local', false, null, 200],
  ] as const)('%s: price_includes_vat=%s vat_rate=%s answers %s', async (tax_mode, price_includes_vat, vat_rate, status) => {
    vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ tax_mode }));
    mocks.productOverride = { ...product, price_includes_vat, vat_rate };
    const response = await POST(makeRequest(guest));
    expect(response.status).toBe(status);
    if (status === 422) expect(await response.json()).toMatchObject({ code: 'MANAGED_NET_PRICE_UNAVAILABLE' });
    vi.mocked(getCheckoutConfig).mockResolvedValue(await config({ tax_mode: 'local' }));
  });

  it('saves required custom fields with the order before the client secret', async () => {
    mocks.productOverride = { ...product, custom_checkout_fields: [{ id: 'nick', type: 'text', label: 'Nick', required: true, max_length: 50 }] };
    const refused = await POST(makeRequest(guest));
    expect(refused.status).toBe(400);
    expect((await refused.json()).details).toHaveProperty('nick');
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    const response = await POST(makeRequest({ ...guest, customFieldValues: { nick: 'ada' } }));
    expect(response.status).toBe(200);
    expect(places()[0][1].p_order.custom_field_values).toEqual({ nick: 'ada' });
  });

  it('saves profile answers Sellf collects and leaves invoice modules to Stripe', async () => {
    mocks.productOverride = { ...product, checkout_profile: { v: 1, modules: [
      { id: 'buyer', types: ['person'] }, { id: 'phone', required: true },
    ] } };
    const refused = await POST(makeRequest(guest));
    expect(refused.status).toBe(422);
    expect((await refused.json()).errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: expect.stringContaining('phone') })]));
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    const response = await POST(makeRequest({ ...guest, moduleValues: { phone: '+48 600 100 200' } }));
    expect(await response.json()).toHaveProperty('clientSecret');
    expect(details()[0][1]).toMatchObject({ p_session_id: 'cs_test_mp', p_details: expect.objectContaining({ phone: expect.anything() }) });
    expect(details()[0][1].p_details).not.toHaveProperty('buyer');
  });

  it('gives no client secret when the profile answers cannot be saved', async () => {
    mocks.productOverride = { ...product, checkout_profile: { v: 1, modules: [{ id: 'phone', required: true }] } };
    mocks.adminRpc.mockImplementation(async (name: string) => name === 'place_order'
      ? { data: { success: true, transaction_id: 'tx-1' }, error: null } : { data: null, error: { message: 'down' } });
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValue({ status: 'open', metadata: { product_id: PRODUCT.id } });
    const response = await POST(makeRequest({ ...guest, moduleValues: { phone: '+48 600 100 200' } }));
    expect(await response.json()).not.toHaveProperty('clientSecret');
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_mp');
  });

  it('holds a limited sale when the frame opens, not at a later "Pay"', async () => {
    mocks.productOverride = { ...product, sale_price: 400, sale_quantity_limit: 1 };
    vi.mocked(holdCheckout).mockResolvedValue({ ok: true, limited: true });
    const response = await POST(makeRequest(guest));
    expect(response.status).toBe(200);
    expect(vi.mocked(holdCheckout).mock.calls.at(-1)![1]).toMatchObject({ sessionId: 'cs_test_mp', unitPrice: 400 });
    expect(vi.mocked(holdCheckout).mock.calls.at(-1)![1].store).not.toBe(false);
    expect(places()[0][1].p_order.metadata).not.toHaveProperty('checkout_holds');
    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params.expires_at - Math.floor(Date.now() / 1000)).toBeCloseTo(3600, -1);
  });

  it('expires the frame when the last unit went to another tab', async () => {
    mocks.productOverride = { ...product, sale_price: 400, sale_quantity_limit: 1 };
    vi.mocked(holdCheckout).mockResolvedValueOnce({ ok: true, limited: true }).mockResolvedValueOnce({ ok: false, reason: 'sale', left: 0 });
    mocks.verifyBinding.mockReturnValue(true);
    mocks.sessionsRetrieve.mockResolvedValue({ status: 'open', metadata: { product_id: PRODUCT.id } });
    const response = await POST(makeRequest(guest));
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty('clientSecret');
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_mp');
  });
});

describe('the session a guest started, after signing in', () => {
  const pair = { clientSecret: 'cs_test_guest_secret_x', bindingToken: 'binding' };
  const guestSession = (fields: Record<string, unknown>) => ({ id: 'cs_test_guest', status: 'open', payment_status: 'unpaid',
    payment_intent: null, metadata: { product_id: PRODUCT.id, user_id: '' }, ...fields });
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({ data: { user: SIGNED_IN } });
    // The token is signed for a guest.
    mocks.verifyBinding.mockImplementation((...args: unknown[]) => (args[1] as { userId: string | null }).userId === null);
  });
  it.each(['one_time', 'subscription'])('opens no account session while the guest payment is processing (%s)', async type => {
    mocks.productOverride = { product_type: type, billing_interval: 'month', billing_interval_count: 1, recurring_price: 100 };
    mocks.sessionsRetrieve.mockResolvedValue(guestSession({ status: 'complete', payment_intent: { status: 'processing' } }));
    const response = await POST(makeRequest({ ownSession: pair }));
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('CHECKOUT_PAYMENT_PENDING');
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
  it('expires the unpaid guest session and opens one for the account', async () => {
    mocks.sessionsRetrieve.mockResolvedValue(guestSession({}));
    const response = await POST(makeRequest({ ownSession: pair }));
    expect(response.status).toBe(200);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith('cs_test_guest');
    expect((await response.json()).checkoutSessionId).toBe('cs_test_1');
    expect(mocks.sessionsCreate.mock.calls[0][0].metadata.user_id).toBe(SIGNED_IN.id);
  });
});
