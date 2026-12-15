// @vitest-environment happy-dom
/** W429-13: a guest's typed address survives a refresh of the checkout tab (tab storage only, per product). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { forgetCheckoutEmail, readRememberedCheckoutEmail, rememberCheckoutEmail } from '@/lib/checkout/remembered-email';

beforeEach(() => window.sessionStorage.clear());
afterEach(() => window.sessionStorage.clear());

describe('remembered checkout email', () => {
  it('returns what the buyer typed for that product after a reload', () => {
    rememberCheckoutEmail('course', ' Buyer@Example.com ');
    expect(readRememberedCheckoutEmail('course')).toBe('Buyer@Example.com');
  });

  it('keeps products apart and ignores values that are not an address', () => {
    rememberCheckoutEmail('course', 'a@example.com');
    expect(readRememberedCheckoutEmail('other')).toBeUndefined();
    rememberCheckoutEmail('other', 'not-an-address');
    expect(readRememberedCheckoutEmail('other')).toBeUndefined();
  });

  it('forgets the address once the purchase no longer needs it', () => {
    rememberCheckoutEmail('course', 'a@example.com');
    forgetCheckoutEmail('course');
    expect(readRememberedCheckoutEmail('course')).toBeUndefined();
  });

  it('is silent when storage is unavailable', () => {
    const original = window.sessionStorage.getItem;
    window.sessionStorage.getItem = () => { throw new Error('denied'); };
    try { expect(readRememberedCheckoutEmail('course')).toBeUndefined(); } finally { window.sessionStorage.getItem = original; }
  });
});

describe('the address does not stay in the tab after a purchase (W429b)', () => {
  it('is forgotten when the payment status page records a successful purchase', () => {
    const view = readFileSync(path.resolve(__dirname, '../../../src/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView.tsx'), 'utf8');
    const afterGuard = view.slice(view.indexOf('if (!isSuccessfulPurchase) return;'));
    expect(afterGuard.slice(0, 400)).toContain('forgetCheckoutEmail(product.slug)');
  });
});
