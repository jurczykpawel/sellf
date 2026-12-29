import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ captcha: vi.fn(), rpc: vi.fn(), from: vi.fn(), event: vi.fn(), rate: vi.fn(), identity: vi.fn(), invoice: vi.fn(), after: vi.fn(), token: vi.fn(), signer: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), writes: vi.fn(), collect: true, user: null as null | { id: string; email: string } }));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: mocks.after }));
vi.mock('@/lib/invoicing/service', () => ({ issueInvoiceForTransaction: mocks.invoice }));
vi.mock('@/lib/orders/transfer-token', () => ({ signTransferToken: mocks.token, createTransferTokenSigner: mocks.signer }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: vi.fn() }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: mocks.captcha }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ collect_terms_of_service: mocks.collect }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }) }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: mocks.rate, checkRateLimitForIdentifier: mocks.identity, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: mocks.event }));
vi.mock('@/lib/events/checkout', () => ({ resolveEventCheckout: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({ checkout: { sessions: { retrieve: mocks.retrieve, expire: mocks.expire } } }) }));
vi.mock('@/lib/stripe/instance-marker', () => ({ readStripeInstanceMarker: () => null, isForeignStripeMarker: async () => false }));
vi.mock('@/lib/services/product-validation', () => ({ ProductValidationService: { validateEmail: async () => true, validateTemporalAvailability: vi.fn() } }));
import { POST } from '@/app/api/orders/bank-transfer/route';
import { signCheckoutBinding } from '@/lib/security/checkout-binding';
const productId = '10000000-0000-4000-8000-000000000001';
const product = { id: productId, name: 'Workshop', price: 100, currency: 'PLN', vat_rate: 23, price_includes_vat: false,
  custom_checkout_fields: [], checkout_profile: { v: 1, modules: [
    { id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] },
    { id: 'quantity', min: 1, max: 10, mode: 'checkout' },
  ] } };
const body = { productId, email: 'buyer@example.com', termsAccepted: true, captchaToken: 'solved', moduleValues: {
  quantity: 2, buyer: { type: 'organization', company_name: 'Example', nip: '5260250274', address: 'Main 1', city: 'Warszawa', postal_code: '00-001', country: 'PL' },
} };
function request(value: unknown) { return new NextRequest('http://localhost/api/orders/bank-transfer', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
}); }
beforeEach(() => {
  vi.clearAllMocks(); mocks.collect = true; mocks.user = null; mocks.captcha.mockResolvedValue({ success: true }); mocks.rate.mockResolvedValue(true); mocks.identity.mockResolvedValue(true);
  mocks.event.mockResolvedValue(undefined); mocks.invoice.mockResolvedValue(null); mocks.token.mockReturnValue('signed'); mocks.signer.mockReturnValue(mocks.token);
  mocks.from.mockImplementation((table: string) => {
    const data = table === 'products' ? product : { bank_transfer_enabled: true, bank_account_holder: 'Example', bank_account_number: 'PL61109010140000071219812874' };
    const query = { select: () => query, eq: () => query, like: () => query, is: () => query, order: () => query,
      data: [], count: 0, error: null, update: () => { mocks.writes(table); return query; }, delete: () => query, single: async () => ({ data, error: null }) }; return query;
  });
  mocks.rpc.mockImplementation(async (name: string) => name === 'get_product_order_bumps' ? { data: [], error: null }
    : { data: { transaction_id: productId, order_number: 1, amount: 24600, currency: 'PLN', dueAt: '2026-12-01', transfer: {} }, error: null });
});
describe('public bank transfer endpoint', () => {
  it('requires link configuration before writing an order', async () => {
    mocks.signer.mockImplementationOnce(() => { throw new Error('Configuration required'); });
    expect((await POST(request(body))).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('requires a captcha token before touching order data', async () => {
    expect((await POST(request({ ...body, captchaToken: undefined }))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('uses the configured verification provider and refuses an unsuccessful result', async () => {
    mocks.captcha.mockResolvedValue({ success: false });
    expect((await POST(request(body))).status).toBe(403);
    expect(mocks.captcha).toHaveBeenCalledWith('solved');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('uses module quantity and locally computed VAT without creating a Stripe object', async () => {
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('bank_transfer_order', expect.objectContaining({
      p_order: expect.objectContaining({ customer_email: body.email, order_details: expect.objectContaining({ buyer: expect.objectContaining({ terms_accepted: true }) }) }),
      p_lines: [expect.objectContaining({ quantity: 2, unit_price: 100, total_price: 200, vat_rate: 23, tax_behavior: 'exclusive' })],
    }));
    expect((await response.json()).amount).toBe(24600);
    // E-mail and NIP, each counted for the network and in total.
    expect(mocks.identity).toHaveBeenCalledTimes(4);
  });
  it('schedules automatic invoicing after the response and includes an order link token', async () => {
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect((await response.json()).token).toBe('signed');
    expect(mocks.invoice).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledTimes(1);
    await mocks.after.mock.calls[0][0]();
    expect(mocks.invoice).toHaveBeenCalledWith(productId, { client: expect.anything() });
  });
  it('refuses products without an enabled profile', async () => {
    const old = product.checkout_profile;
    try {
      Object.assign(product, { checkout_profile: null });
      expect((await POST(request(body))).status).toBe(400);
      expect(mocks.rpc).not.toHaveBeenCalled();
    } finally { product.checkout_profile = old; }
  });
  it('maps the atomic unpaid limit to 429', async () => {
    mocks.rpc.mockImplementation(async (name: string) => name === 'get_product_order_bumps' ? { data: [] } : { error: { code: 'P0429' } });
    expect((await POST(request(body))).status).toBe(429);
  });
  it('keeps a placed order successful when webhook delivery awaits recovery', async () => {
    mocks.event.mockRejectedValueOnce(new Error('queue unavailable'));
    expect((await POST(request(body))).status).toBe(200);
  });
  it('refuses mismatched quantity and missing consent', async () => {
    expect((await POST(request({ ...body, quantity: 1 }))).status).toBe(400);
    expect((await POST(request({ ...body, termsAccepted: false }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

it.each([[true, false, 400], [false, false, 200], [true, true, 200], [false, true, 200]])
  ('uses shop consent policy (collect=%s, signedIn=%s)', async (collect, signedIn, status) => {
    mocks.collect = collect as boolean;
    mocks.user = signedIn ? { id: 'buyer-id', email: body.email } : null;
    const { termsAccepted: _accepted, ...withoutAcceptance } = body;
    expect((await POST(request(withoutAcceptance))).status).toBe(status);
    if (status === 200) expect(mocks.rpc).toHaveBeenCalledWith('bank_transfer_order', expect.objectContaining({
      p_order: expect.objectContaining({ terms_required: false, order_details: expect.objectContaining({ buyer: expect.objectContaining({ terms_accepted: false }) }) }),
    }));
  });

it('returns 403 for an invalid token with the configured ALTCHA provider', async () => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_TEST_MODE', 'false');
  vi.stubEnv('CLOUDFLARE_TURNSTILE_SITE_KEY', '');
  vi.stubEnv('NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY', '');
  vi.stubEnv('ALTCHA_HMAC_KEY', 'local-transfer-verification');
  try {
    const { getCaptchaProvider } = await import('@/lib/captcha/config');
    const { verifyCaptchaToken } = await vi.importActual<typeof import('@/lib/captcha/verify')>('@/lib/captcha/verify');
    expect(getCaptchaProvider()).toBe('altcha');
    mocks.captcha.mockImplementation(verifyCaptchaToken);
    const response = await POST(request({ ...body, captchaToken: 'invalid' }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Captcha required' });
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});

describe('order size', () => {
  // 100 participants valid for the modules: the placed payload is far over the place_order limit.
  const bigProfile = { v: 1, modules: [
    { id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] },
    { id: 'quantity', min: 1, max: 100, mode: 'checkout' },
    { id: 'participants', required: true, prefill_from_buyer: false },
  ] };
  const name = '漢'.repeat(100);
  const participants = Array.from({ length: 100 }, (_, i) => ({ first_name: name, last_name: name, email: `${'u'.repeat(60)}${i}@${'d'.repeat(60)}.example.com` }));
  const bigBody = { ...body, moduleValues: { ...body.moduleValues, quantity: 100, participants } };
  const rpcNames = () => mocks.rpc.mock.calls.map(([rpcName]) => rpcName);

  it('refuses an order whose placed payload exceeds the place_order limit with a field error, before any write', async () => {
    const old = product.checkout_profile;
    try {
      Object.assign(product, { checkout_profile: bigProfile });
      const response = await POST(request(bigBody));
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ errors: [{ field: 'moduleValues', code: 'details_too_large' }] });
      expect(rpcNames()).not.toContain('store_checkout_attribution');
      expect(rpcNames()).not.toContain('bank_transfer_order');
    } finally { product.checkout_profile = old; }
  });

  it('does not read every invalid-argument refusal (22023) from the placement as a size problem', async () => {
    mocks.rpc.mockImplementation(async (rpcName: string) => rpcName === 'get_product_order_bumps' ? { data: [], error: null }
      : rpcName === 'bank_transfer_order' ? { data: null, error: { code: '22023', message: 'Transfer unavailable' } } : { data: null, error: null });
    const response = await POST(request(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Order placement failed' });
  });
});

it('refuses a shared domain ending as the license domain before placing the order', async () => {
  const fields = product.custom_checkout_fields;
  try {
    Object.assign(product, { custom_checkout_fields: [{ id: '_sellf_license_domain', type: 'domain', label: 'Domain', required: true, max_length: 253 }] });
    const response = await POST(request({ ...body, customFieldValues: { _sellf_license_domain: 'com.pl' } }));
    expect(response.status).toBe(400);
    expect((await response.json()).fieldErrors).toEqual({ _sellf_license_domain: 'shared_domain' });
    expect(mocks.rpc).not.toHaveBeenCalledWith('bank_transfer_order', expect.anything());
  } finally { product.custom_checkout_fields = fields; }
});

it('refuses a managed product before placing a transfer', async () => {
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { ...product, sales_mode: 'managed' } }) };
  mocks.from.mockReturnValueOnce(query);
  const response = await POST(request(body));
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: 'MANAGED_BANK_TRANSFER_UNAVAILABLE' });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('requires product currency on a traditional bank transfer', async () => {
  const result = await POST(request({ ...body, currency: 'EUR' }));
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({ code: 'PRODUCT_CURRENCY_REQUIRED' });
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect((await POST(request({ ...body, currency: 'PLN' }))).status).toBe(200);
});

// #166: the countdown of an add-on ends its special price for a transfer too.
it('refuses a transfer that would silently drop a shown special price, then charges the regular price', async () => {
  const bumpId = '10000000-0000-4000-8000-000000000002';
  mocks.rpc.mockImplementation(async (name: string) => name === 'get_product_order_bumps'
    ? { data: [{ bump_id: 'ob-1', bump_product_id: bumpId, bump_currency: 'PLN', bump_price: 49, original_price: 79,
        urgency_duration_minutes: 30, bump_access_duration: null }], error: null }
    : { data: { transaction_id: productId, order_number: 1, amount: 32339, currency: 'PLN', transfer: {} }, error: null });
  mocks.from.mockImplementation((table: string) => {
    const data = table === 'products' ? product : { bank_transfer_enabled: true, bank_account_holder: 'Example', bank_account_number: 'PL61109010140000071219812874' };
    const query = { select: () => query, eq: () => query, update: () => { mocks.writes(table); return query; }, delete: () => query, single: async () => ({ data, error: null }),
      in: () => ({ eq: async () => ({ data: [{ id: bumpId, name: 'Addon', currency: 'PLN', vat_rate: 0, price_includes_vat: true }], error: null }) }) };
    return query;
  });
  const selected = { ...body, bumpProductIds: [bumpId] };
  const refused = await POST(request({ ...selected, shownBumpOffers: [bumpId] }));
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'BUMP_OFFER_ENDED', endedBumpOffers: [bumpId] });
  expect(mocks.rpc).not.toHaveBeenCalledWith('bank_transfer_order', expect.anything());
  expect((await POST(request(selected))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('bank_transfer_order', expect.objectContaining({
    p_lines: expect.arrayContaining([expect.objectContaining({ item_type: 'order_bump', unit_price: 79 })]),
  }));
});

describe('transfer after a started card payment', () => {
  const account = { id: '20000000-0000-4000-8000-000000000001', email: 'account@example.com' };
  const pair = (userId: string | null) => ({ clientSecret: 'cs_test_card_secret_x',
    bindingToken: signCheckoutBinding({ stripeObjectId: 'cs_test_card', userId, productId }) });
  const stripeSession = (fields: Record<string, unknown> = {}, userId = '') => ({ id: 'cs_test_card', status: 'open',
    payment_status: 'unpaid', payment_intent: null, metadata: { product_id: productId, user_id: userId }, ...fields });
  const orders = () => mocks.rpc.mock.calls.filter(([name]) => name === 'bank_transfer_order').length;
  beforeEach(() => {
    vi.stubEnv('CHECKOUT_BINDING_SECRET', 'transfer-card-session-test');
    mocks.retrieve.mockResolvedValue(stripeSession());
    mocks.expire.mockResolvedValue({});
  });
  it.each([
    ['paid', { status: 'complete', payment_status: 'paid' }, 'CHECKOUT_PAYMENT_PAID'],
    ['processing', { status: 'complete', payment_intent: { status: 'processing' } }, 'CHECKOUT_PAYMENT_PENDING'],
    ['waiting for the bank', { payment_intent: { status: 'requires_action' } }, 'CHECKOUT_PAYMENT_ACTION'],
  ])('places no order while the card payment is %s', async (_name, fields, code) => {
    mocks.retrieve.mockResolvedValue(stripeSession(fields));
    const response = await POST(request({ ...body, cardSession: pair(null) }));
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe(code);
    expect(orders()).toBe(0);
    expect(mocks.identity).not.toHaveBeenCalled();
  });
  it('expires an unpaid card session, then places one order', async () => {
    const response = await POST(request({ ...body, cardSession: pair(null) }));
    expect(response.status).toBe(200);
    expect(mocks.expire).toHaveBeenCalledWith('cs_test_card');
    expect(mocks.writes).toHaveBeenCalledWith('payment_transactions');
    expect(mocks.expire.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder.at(-1)!);
    expect(orders()).toBe(1);
  });
  it('places no order when Stripe cannot answer', async () => {
    mocks.retrieve.mockRejectedValue(new Error('unavailable'));
    expect((await POST(request({ ...body, cardSession: pair(null) }))).status).toBe(503);
    expect(orders()).toBe(0);
  });
  it('asks Stripe nothing without a card session', async () => {
    expect((await POST(request(body))).status).toBe(200);
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });
  it('checks the session a guest started for the buyer who has since signed in', async () => {
    mocks.user = account;
    mocks.retrieve.mockResolvedValue(stripeSession({ status: 'complete', payment_intent: { status: 'processing' } }));
    expect((await POST(request({ ...body, cardSession: pair(null) }))).status).toBe(409);
    expect(orders()).toBe(0);
  });
  it.each([['signed in', account], ['guest', null]])('refuses the session of another account (%s)', async (_name, user) => {
    mocks.user = user;
    const response = await POST(request({ ...body, cardSession: pair('another-account') }));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('CHECKOUT_BINDING');
    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(orders()).toBe(0);
  });
});
