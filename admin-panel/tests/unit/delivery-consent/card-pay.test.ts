/** POST /api/update-payment-metadata: the server reads the order and refuses "Pay" without the consent. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const BUMP_ID = '22222222-2222-4222-8222-222222222222';
const mocks = vi.hoisted(() => ({
  lines: [] as unknown[], product: {} as Record<string, unknown>, writes: [] as { table: string; value: any }[],
  mode: 'payment', stripeUpdate: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: 1, error: null }),
    from: (table: string) => {
      const result = () => table === 'payment_line_items' ? { data: mocks.lines, error: null }
        : table === 'products' ? { data: mocks.product, error: null } : { data: [{ id: 'tx' }], error: null };
      const query: any = {
        select: () => query, eq: () => query, match: () => query, single: async () => result(), maybeSingle: async () => ({ data: null, error: null }),
        update: (value: unknown) => { mocks.writes.push({ table, value }); return query; },
        upsert: (value: unknown) => { mocks.writes.push({ table, value }); return query; },
        then: (resolve: (value: unknown) => unknown) => resolve(result()),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.9' }));
vi.mock('@/lib/checkout/buyer-email', () => ({ buyerEmailProblem: async () => null }));
vi.mock('@/lib/security/checkout-binding', () => ({ verifyCheckoutBinding: () => true }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ tax_mode: 'local' }) }));
vi.mock('@/lib/checkout/invoice-recipient-setting', () => ({ readInvoiceRecipientEnabled: async () => false }));
vi.mock('@/lib/attribution/store', () => ({ refreshCheckoutConsent: async () => true }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({ checkout: { sessions: {
    retrieve: async () => ({ status: 'open', mode: mocks.mode, metadata: { product_id: PRODUCT_ID }, expires_at: 2_000_000_000 }),
    update: mocks.stripeUpdate,
  } } }),
}));
import { POST } from '@/app/api/update-payment-metadata/route';

const consentProduct = (id: string, name: string) => ({ id, name, sales_mode: 'direct', delivery_consent_required: true, delivery_consent_text_pl: 'Od razu', delivery_consent_text_en: 'Right away' });
const line = (product: unknown, item_type = 'main_product') => ({ item_type, products: product });
const pay = async (extra: Record<string, unknown> = {}) => {
  const response = await POST(new NextRequest('http://localhost/api/update-payment-metadata', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ clientSecret: 'cs_test_consent1_secret_x', bindingToken: 'b', productId: PRODUCT_ID, email: 'anna@example.com', termsAccepted: true, locale: 'pl', ...extra }),
  }));
  return { status: response.status, body: await response.json() };
};
const saved = () => mocks.writes.find(write => write.value.delivery_consent !== undefined);
const ticked = { text: 'Od razu', productIds: [PRODUCT_ID] };

beforeEach(() => {
  vi.stubEnv('SITE_URL', 'http://localhost:3000');
  mocks.writes.length = 0; mocks.mode = 'payment'; mocks.stripeUpdate.mockReset();
  mocks.product = { ...consentProduct(PRODUCT_ID, 'TakeOS'), checkout_profile: null, currency: 'PLN', sale_quantity_limit: null };
  mocks.lines = [line(consentProduct(PRODUCT_ID, 'TakeOS'))];
});

describe('consent at "Pay" by card', () => {
  it('refuses without the tick, returns the field to show and leaves the payment untouched', async () => {
    const { status, body } = await pay();
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'DELIVERY_CONSENT_REQUIRED', deliveryConsent: [{ text: 'Od razu', productIds: [PRODUCT_ID], productNames: ['TakeOS'] }] });
    expect(mocks.stripeUpdate).not.toHaveBeenCalled();
    expect(saved()).toBeUndefined();
  });

  it('stores what the buyer saw, with a version, the language and a server date', async () => {
    const { status } = await pay({ deliveryConsent: [ticked] });
    expect(status).toBe(200);
    expect(saved()?.value.delivery_consent).toEqual({ required: true, locale: 'pl', acceptedAt: expect.stringMatching(/^\d{4}-/),
      items: [{ text: 'Od razu', version: expect.stringMatching(/^[0-9a-f]{12}$/), productIds: [PRODUCT_ID], productNames: ['TakeOS'] }] });
  });

  it('refuses an add-on put in the order after the box was ticked', async () => {
    mocks.lines = [...mocks.lines, line(consentProduct(BUMP_ID, 'Pack'), 'order_bump')];
    expect((await pay({ deliveryConsent: [ticked] })).status).toBe(400);
    expect((await pay({ deliveryConsent: [{ text: 'Od razu', productIds: [PRODUCT_ID, BUMP_ID] }] })).status).toBe(200);
  });

  it('asks again with the new text after the seller changes it', async () => {
    mocks.lines = [line({ ...consentProduct(PRODUCT_ID, 'TakeOS'), delivery_consent_text_pl: 'Nowa treść' })];
    const { status, body } = await pay({ deliveryConsent: [ticked] });
    expect(status).toBe(400);
    expect(body.deliveryConsent[0].text).toBe('Nowa treść');
  });

  it('notes that no consent was needed for a product without the field', async () => {
    mocks.lines = [line({ ...consentProduct(PRODUCT_ID, 'TakeOS'), delivery_consent_required: false })];
    expect((await pay()).status).toBe(200);
    expect(saved()?.value.delivery_consent).toEqual({ required: false });
  });

  it('asks a subscription buyer too and keeps the record for the first invoice', async () => {
    mocks.mode = 'subscription';
    expect((await pay()).status).toBe(400);
    expect((await pay({ deliveryConsent: [ticked] })).status).toBe(200);
    expect(saved()).toMatchObject({ table: 'subscription_checkout_fields', value: { product_id: PRODUCT_ID, delivery_consent: { required: true } } });
  });
});
