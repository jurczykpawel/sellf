import { describe, it, expect } from 'vitest';
import { paymentElementWallets } from '@/lib/checkout/payment-element-wallets';

const base = { enabled: true, applePay: true, googlePay: true };

describe('paymentElementWallets', () => {
  it('hides Link when enable_link is false', () => {
    expect(paymentElementWallets({ ...base, link: false }).link).toBe('never');
  });
  it('keeps Link on auto when enabled or config missing', () => {
    expect(paymentElementWallets({ ...base, link: true }).link).toBe('auto');
    expect(paymentElementWallets(undefined).link).toBe('auto');
  });
  it('keeps Apple/Google Pay behaviour', () => {
    expect(paymentElementWallets({ ...base, applePay: false, link: true })).toMatchObject({ applePay: 'never', googlePay: 'auto' });
  });
});
