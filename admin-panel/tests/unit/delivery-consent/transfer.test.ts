/** POST /api/orders/bank-transfer: no order without the consent, and the order carries what was ticked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), product: {} as Record<string, unknown> }));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/invoicing/service', () => ({ issueInvoiceForTransaction: vi.fn() }));
vi.mock('@/lib/orders/transfer-token', () => ({ createTransferTokenSigner: () => () => 'signed' }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: vi.fn() }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: (table: string) => {
  const data = table === 'products' ? mocks.product : { bank_transfer_enabled: true, bank_account_holder: 'Example', bank_account_number: 'PL61109010140000071219812874' };
  const query = { select: () => query, eq: () => query, like: () => query, is: () => query, order: () => query,
    data: [], count: 0, error: null, single: async () => ({ data, error: null }) }; return query;
} }) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ collect_terms_of_service: false }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: '30000000-0000-4000-8000-000000000001', email: 'marek@example.com' } } }) } }) }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
vi.mock('@/lib/security/identity-rate-limit', () => ({ checkIdentityRateLimit: async () => true }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: vi.fn() }));
vi.mock('@/lib/events/checkout', () => ({ resolveEventCheckout: vi.fn() }));
vi.mock('@/lib/services/product-validation', () => ({ ProductValidationService: { validateEmail: async () => true, validateTemporalAvailability: vi.fn() } }));
vi.mock('@/lib/attribution/store', () => ({ ATTRIBUTION_REF_KEY: 'sf_attr_ref', attributionRequestContext: async () => ({}), storeCheckoutAttribution: vi.fn() }));
import { POST } from '@/app/api/orders/bank-transfer/route';

const productId = '10000000-0000-4000-8000-000000000001';
const place = async (extra: Record<string, unknown> = {}) => {
  const response = await POST(new NextRequest('http://localhost/api/orders/bank-transfer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, email: 'marek@example.com', captchaToken: 'ok', locale: 'en',
      moduleValues: { buyer: { type: 'organization', company_name: 'Example', nip: '5260250274', address: 'Main 1', city: 'Warszawa', postal_code: '00-001', country: 'PL' } }, ...extra }),
  }));
  return { status: response.status, body: await response.json() };
};
const placedOrder = () => mocks.rpc.mock.calls.find(([name]) => name === 'bank_transfer_order')?.[1].p_order;

beforeEach(() => {
  mocks.product = { id: productId, name: 'TakeOS', price: 100, currency: 'PLN', vat_rate: 23, price_includes_vat: true, custom_checkout_fields: [],
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] },
    delivery_consent_required: true, delivery_consent_text_pl: 'Od razu', delivery_consent_text_en: 'Right away' };
  mocks.rpc.mockReset().mockImplementation(async (name: string) => name === 'get_product_order_bumps' ? { data: [], error: null }
    : { data: { transaction_id: productId, order_number: 1, amount: 10000, currency: 'PLN', dueAt: '2026-12-01', transfer: {} }, error: null });
});

describe('consent for a transfer order', () => {
  it('places no order without the tick, also for a signed-in buyer', async () => {
    const { status, body } = await place();
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'DELIVERY_CONSENT_REQUIRED', deliveryConsent: [{ text: 'Right away', productNames: ['TakeOS'] }] });
    expect(placedOrder()).toBeUndefined();
  });

  it('carries the record in the order it places', async () => {
    expect((await place({ deliveryConsent: [{ text: 'Right away', productIds: [productId] }] })).status).toBe(200);
    expect(placedOrder().metadata.delivery_consent).toMatchObject({ required: true, locale: 'en', items: [{ text: 'Right away' }] });
  });

  it('works as before for a product without the field', async () => {
    mocks.product = { ...mocks.product, delivery_consent_required: false };
    expect((await place()).status).toBe(200);
    expect(placedOrder().metadata.delivery_consent).toEqual({ required: false });
  });
});
