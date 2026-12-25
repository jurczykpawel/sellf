/**
 * Payment providers Sellf knows, by behaviour class. Mirrors the `payment_providers` registry rows
 * (parity test: tests/unit/payment-provider-registry.integration.test.ts).
 * - gateway: money moves through an integrated gateway; refunds go back through it.
 * - offline: bank transfer with its "awaiting payment" cycle.
 * - external: paid outside Sellf; Sellf only records the order.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql
 */
export type PaymentProviderKind = 'gateway' | 'offline' | 'external';

export const PAYMENT_PROVIDERS = {
  stripe: { kind: 'gateway' },
  bank_transfer: { kind: 'offline' },
  import: { kind: 'external' },
  // A zero event order: nothing to refund or invoice.
  free: { kind: 'external' },
} as const satisfies Record<string, { kind: PaymentProviderKind }>;

export type PaymentProviderId = keyof typeof PAYMENT_PROVIDERS;

/** Behaviour class of a stored `payment_provider`, or null for a provider this code does not know. */
export function providerKind(id: string | null | undefined): PaymentProviderKind | null {
  if (!id || !Object.hasOwn(PAYMENT_PROVIDERS, id)) return null;
  return PAYMENT_PROVIDERS[id as PaymentProviderId].kind;
}
