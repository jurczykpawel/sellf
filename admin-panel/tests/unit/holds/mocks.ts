/** Module mocks shared by the hold tests: Stripe, request headers, captcha, outgoing mail. */
import { vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { visitor } = await import('../../helpers/shop-checkout');
  return { headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }), cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }) };
});
vi.mock('@/lib/stripe/server', async () => {
  const { stripe } = await import('../../helpers/shop-checkout');
  return { getStripeServer: async () => stripe };
});
vi.mock('@/lib/supabase/server', async () => {
  const { anonClient } = await import('../../helpers/shop-checkout');
  return { createClient: async () => anonClient(), createPublicClient: () => anonClient() };
});
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto', expires_hours: 24,
  collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'], stripePresetId: null,
}) }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/captcha/config', () => ({ getCaptchaConfig: () => ({ provider: 'none' }) }));
vi.mock('@/lib/actions/validate-email', () => ({ validateEmailAction: async () => ({ isValid: true, isDisposable: false }) }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: async () => ({ sent: false }) }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: async () => undefined }));
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: () => undefined }));
process.env.SELLF_EMBED_ALLOWED_ORIGINS = process.env.SITE_URL || 'http://localhost:3777';
process.env.TRUSTED_PROXY = 'true';
