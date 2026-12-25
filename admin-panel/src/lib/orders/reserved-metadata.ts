/**
 * Order metadata keys the shop itself writes or reads (checkout, fulfilment, disputes, database functions).
 * Order notes (PATCH /api/v1/payments/:id) may use any other name.
 */
const SHOP_KEYS = new Set([
  // Read or written by database functions
  'access_on_placement', 'delivery_consent', 'base_unit_price', 'base_bump_prices', 'bump_count', 'bump_product_ids', 'bump_product_ids_full', 'checkout_holds', 'converted_from_pending', 'form_confirmed',
  'coupon_id', 'coupon_not_redeemed', 'dispute_created', 'dispute_id', 'dispute_reason', 'dispute_status', 'event_ip', 'has_bump',
  'has_coupon', 'locale', 'oversold', 'reconciliation_reason',
  // Checkout metadata saved with the order, and what fulfilment reads from it
  'address', 'bump_product_id', 'bump_product_name', 'city', 'company_name', 'country', 'coupon_code', 'coupon_discount',
  'custom_amount', 'discount_amount', 'fx_rounding', 'email', 'embed_session_id', 'first_name', 'fullName', 'full_name', 'is_pwyw', 'last_name',
  'needs_invoice', 'nip', 'postal_code', 'product_id', 'product_name', 'product_slug', 'product_type', 'repurchase',
  'subscription_id', 'success_url', 'terms_accepted', 'user_id',
]);
const SHOP_PREFIXES = ['_', 'sf_', 'sellf_'];

/** The names in `patch` that belong to the shop, in the order given. */
export function reservedMetadataKeys(patch: Record<string, unknown>): string[] {
  return Object.keys(patch).filter(key => SHOP_KEYS.has(key) || SHOP_PREFIXES.some(prefix => key.startsWith(prefix)));
}
