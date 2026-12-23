/**
 * The link sent for a paid order signs in without a click only the browser that placed the order:
 * checkout stores that browser's device hash with the order, and the payment page and its resend
 * use the stored hash instead of the hash of whoever opened the page.
 * @see src/lib/auth/magic-link/device-binding.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deliverMagicLink = vi.hoisted(() => vi.fn<(input: { redirectTo: string }) => Promise<{ ok: true }>>(async () => ({ ok: true })));
const resolvePaymentRefBuyer = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink }));
vi.mock('@/lib/auth/magic-link/payment-ref', () => ({ resolvePaymentRefBuyer }));
vi.mock('@/lib/auth/magic-link/retry', () => ({ queueAuthMailRetry: vi.fn(), markPostCheckoutMailSent: vi.fn(), PURCHASE_PENDING_CODE: 'purchase_pending', ADDRESS_LIMIT_CODE: 'address_rate_limited' }));
vi.mock('@/lib/auth/magic-link/address-limit', () => ({ allowMailToAddress: async () => true, addressMailRetryAfterSeconds: () => 1 }));
vi.mock('@/lib/events/mail', () => ({ eventMailForSlug: async () => ({}) }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true }), isDisposableEmail: async () => false } }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => 'https://shop.example.com' }));

import { requestMagicLink } from '@/lib/auth/magic-link/request';
import { deviceBindingFor, orderDeviceBinding, orderDeviceMetadata } from '@/lib/auth/magic-link/device-binding';

const BUYER = 'A'.repeat(43);
const VISITOR = deviceBindingFor('B'.repeat(43))!;
const PAID = { paymentRef: 'cs_test_abc', captchaToken: 't', flow: 'post_checkout' as const, productSlug: 'course', deviceBinding: VISITOR };
const sentBinding = () => new URL(deliverMagicLink.mock.calls[0][0].redirectTo).searchParams.get('b');

beforeEach(() => { vi.stubEnv('SITE_URL', 'https://shop.example.com'); vi.stubEnv('DEMO_MODE', 'false'); deliverMagicLink.mockClear(); });
afterEach(() => vi.unstubAllEnvs());

describe('device binding of an order', () => {
  const order = (headers: Record<string, string>) => orderDeviceMetadata(new Request('https://shop.example.com/api/create-payment-intent', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: `sf_ml_dev=${BUYER}`, ...headers }, body: '{}',
  }));

  it('is taken from the browser placing the order on the shop page', () => {
    expect(orderDeviceBinding(order({ origin: 'https://shop.example.com' }))).toBe(deviceBindingFor(BUYER));
    expect(order({ cookie: '' })).toEqual({});
  });

  it('is not taken from an order another page makes the browser place', () => {
    expect(order({ origin: 'https://blog.shop.example.com' })).toEqual({});
    expect(order({ 'content-type': 'text/plain' })).toEqual({});
  });

  it('is read back only when it has the shape of a device hash', () => {
    expect(orderDeviceBinding({ sf_device: 'x&evil=1' })).toBeUndefined();
    expect(orderDeviceBinding({ sf_device: 7 })).toBeUndefined();
    expect(orderDeviceBinding(undefined)).toBeUndefined();
  });
});

describe('link for a named paid order', () => {
  const buyer = (deviceBinding?: string) => resolvePaymentRefBuyer.mockResolvedValue({ email: 'paid@example.com', locale: 'pl', ...(deviceBinding ? { deviceBinding } : {}) });

  it('binds to the browser that placed the order, not to the one asking', async () => {
    buyer(deviceBindingFor(BUYER));
    expect(await requestMagicLink(PAID)).toEqual({ ok: true });
    expect(sentBinding()).toBe(deviceBindingFor(BUYER));
  });

  it('carries no binding when the order has none, so the link asks for a click', async () => {
    buyer();
    await requestMagicLink(PAID);
    expect(sentBinding()).toBeNull();
  });
});
