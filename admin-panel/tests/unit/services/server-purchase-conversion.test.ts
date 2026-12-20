/** Purchase from the server carries the consent stored with the order; a bank transfer sends it too (W465). */
import { describe, expect, it } from 'vitest';
import { serverPurchaseConversion } from '@/lib/services/fulfill-paid-order';

const base = { productId: 'p1', productName: 'Course', slug: 'course', amount: 12300, currency: 'pln', email: 'b@example.com', baseUrl: 'https://shop.example' };

describe('serverPurchaseConversion', () => {
  it('card payment from the Stripe webhook: event id from the session, consent from the order', () => {
    const data = serverPurchaseConversion({ ...base, kind: 'stripe', source: 'stripe_webhook', txId: 't1', sessionId: 'cs_1', consent: 'marketing' });
    expect(data).toMatchObject({ eventName: 'Purchase', eventId: 'purchase_cs_1', hasConsent: true, value: 123, currency: 'PLN', eventSourceUrl: 'https://shop.example/p/course' });
    expect(serverPurchaseConversion({ ...base, kind: 'stripe', source: 'stripe_webhook', txId: 't1', sessionId: 'cs_1', consent: 'analytics' })?.hasConsent).toBe(false);
    expect(serverPurchaseConversion({ ...base, kind: 'stripe', source: 'stripe_webhook', txId: 't1', sessionId: 'cs_1', consent: null })?.hasConsent).toBe(false);
  });
  it('bank transfer: sent with the order id as event id', () => {
    expect(serverPurchaseConversion({ ...base, kind: 'offline', txId: 't2', sessionId: null, consent: 'marketing' })).toMatchObject({ eventId: 'purchase_t2', orderId: 't2', hasConsent: true });
  });
  it('a Stripe fulfilment outside the webhook sends nothing (the webhook does)', () => {
    expect(serverPurchaseConversion({ ...base, kind: 'stripe', txId: 't3', sessionId: 'cs_3', consent: 'marketing' })).toBeNull();
  });
});
