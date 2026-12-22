/**
 * Payment provider behaviour classes. The list is compared with the database registry in
 * tests/unit/payment-provider-registry.integration.test.ts.
 * @see src/lib/payments/providers.ts
 */
import { describe, expect, it } from 'vitest';
import { providerKind } from '@/lib/payments/providers';

describe('providerKind', () => {
  it.each([
    ['stripe', 'gateway'],
    ['bank_transfer', 'offline'],
    ['import', 'external'],
  ])('classifies %s as %s', (id, kind) => {
    expect(providerKind(id)).toBe(kind);
  });

  it.each([null, undefined, '', 'tpay', 'constructor', '__proto__', 'Stripe'])('returns null for %s', id => {
    expect(providerKind(id)).toBeNull();
  });
});
