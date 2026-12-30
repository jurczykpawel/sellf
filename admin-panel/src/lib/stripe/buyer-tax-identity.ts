import type Stripe from 'stripe';
import { EU_COUNTRY_CODES } from '@/lib/checkout/eu-countries';

/**
 * The BUYER's tax identity, collected by Sellf's own invoice section (the on-site checkout
 * form). `country` is the buyer's country — NOT the shop's — because Stripe Tax determines
 * the jurisdiction from the customer's location, and EU B2B reverse charge depends on the
 * buyer being in a different EU country than the seller's registration.
 */
export interface BuyerTaxIdentity {
  country?: string | null;
  taxId?: string | null;   // raw NIP / VAT number as typed by the buyer
  address?: string | null; // line1
  city?: string | null;
  postalCode?: string | null;
}

/**
 * Normalize a raw VAT number to Stripe's `eu_vat` format (country-prefixed, no spaces).
 * Buyers often type just the digits (e.g. a PL NIP "1181697228"); Stripe expects "PL1181697228".
 */
export function toEuVatValue(country: string, rawTaxId: string): string {
  const v = rawTaxId.replace(/\s+/g, '').toUpperCase();
  // Already carries a 2-letter prefix → the VAT id is self-describing (its own country is what
  // matters for reverse charge), so trust it even if it differs from the selected address
  // country — but still normalize Greece's GR→EL (ISO code vs VAT prefix).
  if (/^[A-Z]{2}/.test(v)) return v.startsWith('GR') ? `EL${v.slice(2)}` : v;
  // Bare number → prepend the selected country's VAT prefix. Greece is the one EU country whose
  // VAT prefix (EL) differs from its ISO-3166 code (GR).
  const cc = country.trim().toUpperCase();
  return `${cc === 'GR' ? 'EL' : cc}${v}`;
}

export function taxMismatch(session: Stripe.Checkout.Session | null | undefined, buyerCountry?: string, approvedId?: string) {
  const paid = session?.customer_details;
  if (!session?.automatic_tax?.enabled || !['elements', 'custom'].includes(session.ui_mode ?? '') || !paid) return;
  const country = buyerCountry?.trim().toUpperCase();
  const paidCountry = paid.address?.country?.trim().toUpperCase();
  const differentCountry = country && paidCountry && country !== paidCountry;
  if (session.tax_id_collection?.enabled) {
    const expected = approvedId && country && EU_COUNTRY_CODES.has(country) ? toEuVatValue(country, approvedId) : null;
    const ids = paid.tax_ids ?? [];
    const actual = ids[0]?.value ? toEuVatValue(paidCountry || country || '', ids[0].value) : null;
    if (ids.length > 1 || expected !== actual) return differentCountry ? 'both' : 'tax_id';
  }
  if (differentCountry) return 'country';
}

/**
 * stripe_tax ONLY: push the buyer's tax location + EU VAT-ID onto the Stripe Customer so
 * `automatic_tax` computes the correct jurisdiction (from the buyer's country) and applies
 * EU B2B reverse charge (when a valid EU VAT number from another member state is present).
 *
 * FAIL-SAFE: a bad/duplicate VAT-ID or any Stripe API error must NEVER throw out of the
 * checkout path. On a tax-id failure Stripe simply charges VAT (the correct, safe fallback).
 * Local tax mode never calls this (manual TaxRates carry the tax there).
 */
export async function applyBuyerTaxIdentityToCustomer(params: {
  stripe: Stripe;
  customerId: string;
  identity: BuyerTaxIdentity;
}): Promise<void> {
  const { stripe, customerId, identity } = params;
  const country = identity.country?.trim().toUpperCase() || null;
  const rawTaxId = identity.taxId?.trim();
  const value = country && rawTaxId && EU_COUNTRY_CODES.has(country) ? toEuVatValue(country, rawTaxId) : null;

  // The customer keeps only the number this order gives: an earlier one would still apply reverse charge.
  try {
    const existing = await stripe.customers.listTaxIds(customerId, { limit: 100 });
    for (const saved of existing.data) {
      if (saved.value !== value) await stripe.customers.deleteTaxId(customerId, saved.id);
    }
  } catch (e) {
    console.error('[buyer-tax-identity] removing an earlier tax id failed (non-fatal):', e instanceof Error ? e.message : e);
  }

  // Without a country Stripe Tax has no jurisdiction to work from — nothing useful to set.
  if (!country) return;

  // 1) Buyer address on the Customer (country is the load-bearing field for Stripe Tax).
  try {
    await stripe.customers.update(customerId, {
      address: {
        country,
        line1: identity.address ?? undefined,
        city: identity.city ?? undefined,
        postal_code: identity.postalCode ?? undefined,
      },
    });
  } catch (e) {
    console.error('[buyer-tax-identity] customer address update failed (non-fatal):', e instanceof Error ? e.message : e);
  }

  // 2) EU VAT-ID → reverse charge. EU countries only; idempotent; never throws.
  if (!value) return;

  try {
    const existing = await stripe.customers.listTaxIds(customerId, { limit: 100 });
    if (existing.data.some((t) => t.value === value)) return;
    await stripe.customers.createTaxId(customerId, { type: 'eu_vat', value });
  } catch (e) {
    // tax_id_invalid (malformed/unverifiable VAT) or transient API error → log + continue.
    // Stripe then charges VAT instead of reverse charge, which is the safe legal default.
    console.error('[buyer-tax-identity] tax id attach failed (non-fatal, VAT will be charged):', e instanceof Error ? e.message : e);
  }
}
