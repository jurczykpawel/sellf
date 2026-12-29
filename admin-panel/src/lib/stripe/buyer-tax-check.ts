import type Stripe from 'stripe';
import { EU_COUNTRY_CODES } from '@/lib/checkout/eu-countries';
import { applyBuyerTaxIdentityToCustomer, toEuVatValue } from '@/lib/stripe/buyer-tax-identity';
import type { BuyerTaxIdentity } from '@/lib/stripe/buyer-tax-identity';
import { checkViesVat } from '@/lib/validation/vies';
import type { ViesStatus } from '@/lib/validation/vies';

/**
 * The VAT number of one order on its way to Stripe Tax. A number from another EU country than the
 * seller's is asked about in VIES first; one VIES does not know stays out, so VAT is charged.
 * `vies` is the answer to keep with the order; `apply` writes the identity to the customer.
 */
export async function prepareBuyerTaxIdentity(stripe: Stripe, identity: BuyerTaxIdentity, known?: ViesStatus, omit = false) {
  const country = identity.country?.trim().toUpperCase();
  const taxId = identity.taxId?.trim();
  const value = country && taxId && EU_COUNTRY_CODES.has(country) ? toEuVatValue(country, taxId) : null;
  let vies = known;
  // Only a number of another EU country than the seller's is ever kept away from Stripe.
  let foreign = false;
  if ((!vies || vies === 'invalid') && value) {
    let seller: string | undefined;
    try {
      seller = (await stripe.tax.settings.retrieve()).head_office?.address?.country ?? undefined;
    } catch {
      seller = undefined; // unknown seller country: every number is asked about
    }
    foreign = !seller || !value.startsWith(seller === 'GR' ? 'EL' : seller);
    if (foreign && !vies) vies = await checkViesVat(value);
  }
  const taxIdForStripe = omit || (foreign && vies === 'invalid') ? null : value;
  return {
    vies,
    taxId: taxIdForStripe,
    apply: (customerId: string) => applyBuyerTaxIdentityToCustomer({
      stripe, customerId, identity: { ...identity, taxId: taxIdForStripe },
    }),
  };
}
