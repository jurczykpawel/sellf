/** The supporter-list consent travels with the order metadata, like the buyer name. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * POST /api/update-payment-metadata persists the buyer details on the pending
 * payment_transactions row before the payment can be confirmed.
 * Stripe, Supabase and rate limiting are mocked; the route logic runs for real.
 */

const SESSION_ID = 'cs_test_buyer1';
const PI_ID = 'pi_buyer1';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  upsert: vi.fn(async()=>({error:null})),
  customUpdate: vi.fn(async (_value: unknown) => ({ error: null })),
  productRead: vi.fn(),
  sessionsRetrieve: vi.fn(),
  sessionsUpdate: vi.fn(),
  piRetrieve: vi.fn(),
  piUpdate: vi.fn(),
  user: null as null | { id: string; email: string },
}));

vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: vi.fn(async () => ({ consent_provider: 'sellf' })) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } })),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ rpc: mocks.adminRpc, from: () => ({ upsert:mocks.upsert, update: (value: unknown) => ({ match: () => mocks.customUpdate(value) }), select: () => ({ maybeSingle: async () => ({ data: null, error: null }), eq: () => ({ single: mocks.productRead, eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) })),
}));
vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
  checkRateLimitForIdentifier: vi.fn().mockResolvedValue(true),
  hasRateLimitSlot: vi.fn().mockResolvedValue(true),
  getRateLimitIdentifier: vi.fn().mockResolvedValue('ip:203.0.113.9'),
}));
vi.mock('@/lib/services/disposable-email', () => ({
  DisposableEmailService: { isDisposableEmail: vi.fn(async (email: string) => email.endsWith('@mailinator.com')) },
}));
vi.mock('@/lib/security/checkout-binding', () => ({ verifyCheckoutBinding: vi.fn(() => true) }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: vi.fn(async () => ({
    checkout: { sessions: { retrieve: mocks.sessionsRetrieve, update: mocks.sessionsUpdate } },
    paymentIntents: { retrieve: mocks.piRetrieve, update: mocks.piUpdate },
  })),
}));
vi.mock('@/lib/stripe/checkout-config', () => ({
  getCheckoutConfig: vi.fn().mockResolvedValue({ tax_mode: 'local' }),
}));
vi.mock('@/lib/stripe/buyer-tax-identity', () => ({ applyBuyerTaxIdentityToCustomer: vi.fn() }));

import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { POST } from '@/app/api/update-payment-metadata/route';

function makeRequest(objectId: string, extra: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost/api/update-payment-metadata', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({
      clientSecret: `${objectId}_secret_abc`,
      bindingToken: 'binding',
      productId: PRODUCT_ID,
      fullName: 'Jan Kowalski',
      termsAccepted: true,
      needsInvoice: true,
      nip: '5252248481',
      companyName: 'Firma Sp. z o.o.',
      address: 'Prosta 1',
      city: 'Warszawa',
      postalCode: '00-001',
      country: 'PL',
      ...extra,
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks(); mocks.adminRpc.mockReset(); mocks.user = null;
  vi.mocked(getCheckoutConfig).mockResolvedValue({ tax_mode: 'local', collect_terms_of_service: false } as Awaited<ReturnType<typeof getCheckoutConfig>>);
  vi.stubEnv('SITE_URL', 'http://localhost:3000');
  mocks.sessionsRetrieve.mockResolvedValue({ id: SESSION_ID, status: 'open', metadata: { product_id: PRODUCT_ID }, customer: null });
  mocks.piRetrieve.mockResolvedValue({ id: PI_ID, status: 'requires_payment_method', metadata: { product_id: PRODUCT_ID }, customer: null });
  mocks.adminRpc.mockResolvedValue({ data: 1, error: null });
  mocks.productRead.mockResolvedValue({ data: { checkout_profile: null }, error: null });
});

describe('supporter list consent', () => {
  const sent = () => mocks.sessionsUpdate.mock.calls[0][1].metadata;
  it.each([[true, 'true'], [false, '']])('checked=%s is stored as %j', async (checked, stored) => {
    expect((await POST(makeRequest(SESSION_ID, { showSupporterName: checked }))).status).toBe(200);
    expect(sent().show_supporter_name).toBe(stored);
  });
  it('a checkout without the field sends nothing', async () => {
    expect((await POST(makeRequest(SESSION_ID))).status).toBe(200);
    expect(sent()).not.toHaveProperty('show_supporter_name');
  });
  it('a checkout profile stores it too', async () => {
    mocks.productRead.mockResolvedValue({ data: { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }] }, currency: 'PLN' }, error: null });
    const res = await POST(makeRequest(SESSION_ID, { showSupporterName: true, moduleValues: { buyer: { type: 'person', first_name: 'Jan', last_name: 'Nowak', email: 'jan@example.com' } } }));
    expect(res.status).toBe(200);
    expect(sent().show_supporter_name).toBe('true');
  });
});
